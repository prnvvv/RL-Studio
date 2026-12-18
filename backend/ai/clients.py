"""The single hosted client for the Groq Model API (``https://api.groq.com/openai/v1``, one shared ``GROQ_API_KEY``).

* Text, vision and go through the official Groq Python SDK, which documents as compatible with the OpenAI SDK.
* The SDK is always constructed with an explicit ``api_key`` and Groq ``base_url`` so it can never reach another provider's default host. The SDK's own retries are disabled; bounded retries are implemented here.
* Voice transcription uses the Groq ``POST /audio/transcribe`` endpoint and uses ``httpx`` directly.

Credentials are sent only in the Authorization header. Error messages are sanitized: no keys, prompts, audio, images or raw provider bodies.
"""

from __future__ import annotations

import base64
import logging
import random
import time
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import httpx
from groq import APIConnectionError, APITimeoutError, Groq

from .errors import (
    AIAuthError,
    AIConfigurationError,
    AIError,
    AIInvalidInputError,
    AIInvalidResponseError,
    AIModelUnavailableError,
    AIPayloadTooLargeError,
    AIProviderUnavailableError,
    AIQuotaError,
    AIRateLimitError,
    AITimeoutError,
)

logger = logging.getLogger(__name__)

PROVIDER = "groq"
MAX_BACKOFF_SECONDS = 8.0
#: a reasoning budget factor for models that may exhaust max_output_tokens before producing visible text
REASONING_BUDGET_FACTOR = 16
MAX_OUTPUT_TOKENS_CEILING = 8192
#: optional request parameters Groq may reject for a given model; dropped once (and retried) when named in a HTTP 400
DROPPABLE_PARAMS = frozenset({"temperature", "max_output_tokens", "metadata", "reasoning", "response_format"})


class GroqClient:
    provider = PROVIDER

    def __init__(
        self,
        base_url: str,
        api_key: str,
        *,
        timeout: float = 90.0,
        backoff: float = 1.0,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._api_key = (api_key or "").strip()
        self._timeout = timeout
        self._backoff = backoff
        self._transport = transport
        self._sleep = sleep
        self._sdk_client: Groq | None = None

    # -- plumbing ---------------------------------------------------------
    @property
    def configured(self) -> bool:
        return bool(self._api_key)

    def _require_key(self) -> None:
        if not self._api_key:
            raise AIConfigurationError("GROQ_API_KEY is not configured", provider=PROVIDER)

    def _sdk(self) -> Groq:
        """Groq SDK pinned to the Groq base URL (the key is passed explicitly, never read from OPENAI_API_KEY)."""
        self._require_key()
        if self._sdk_client is None:
            http_client = httpx.Client(transport=self._transport, timeout=self._timeout) if self._transport else None
            # The Groq SDK appends '/openai/v1' to base_url itself; pass the host root to avoid '/openai/v1/openai/v1'.
            sdk_base = self.base_url
            for suffix in ("/openai/v1", "/openai/v1/", "/v1", "/v1/"):
                if sdk_base.endswith(suffix):
                    sdk_base = sdk_base[:-len(suffix)].rstrip("/")
                    break
            self._sdk_client = Groq(
                api_key=self._api_key, base_url=sdk_base, timeout=self._timeout, max_retries=0,
                http_client=http_client,
            )
        return self._sdk_client

    def _delay(self, attempt: int, retry_after: float | None) -> float:
        base = retry_after if retry_after is not None else self._backoff * 2 ** (attempt - 1)
        base = min(MAX_BACKOFF_SECONDS, max(0.0, base))
        return base + random.uniform(0, min(0.25, base))

    def _translate(self, exc: Exception, model: str | None) -> tuple[AIError, float | None]:
        """Map a Groq SDK/HTTP exception to a typed AIError."""
        if isinstance(exc, APITimeoutError):
            return AITimeoutError("Groq request timed out", provider=PROVIDER, model=model), None
        if isinstance(exc, APIConnectionError):
            return AIProviderUnavailableError("Groq could not be reached", provider=PROVIDER, model=model), None
        # Groq SDK exceptions (APIStatusError and subclasses) expose ``status_code`` and ``body`` directly.
        status = getattr(exc, "status_code", None)
        if isinstance(status, int):
            body = getattr(exc, "body", None)
            err = self._classify_status(status, model, body)
            err.param = _error_param(body)  # type: ignore[attr-defined]
            headers = getattr(exc, "headers", None) or getattr(getattr(exc, "response", None), "headers", None)
            return err, self._retry_after(headers)
        # httpx-style exceptions may carry a response object.
        response = getattr(exc, "response", None)
        status = getattr(response, "status_code", None)
        if isinstance(status, int):
            return self._classify_status(status, model, None), self._retry_after(getattr(response, "headers", None))
        return AIProviderUnavailableError("unexpected provider failure", provider=PROVIDER, model=model), None

    def _call(self, model: str | None, retries: int, do: Callable[[], Any], droppable: dict[str, Any] | None = None) -> Any:
        """Run an SDK call with bounded retries for transient errors; drop one rejected optional parameter once."""
        attempt = 0
        while True:
            try:
                return do()
            except Exception as exc:  # noqa: BLE001 - SDK/transport raise many types; all are translated to AIError below
                err, retry_after = self._translate(exc, model)
            param = getattr(err, "param", None)
            if droppable is not None and isinstance(err, AIInvalidInputError) and param in droppable and param in DROPPABLE_PARAMS:
                logger.info("groq rejected optional parameter %r; retrying without it", param)
                droppable.pop(param)
                continue
            if isinstance(err, AIRateLimitError) and not err.retryable:  # AIQuotaError: waiting does not help
                raise err
            if not err.retryable or attempt >= retries:
                raise err
            attempt += 1
            self._sleep(self._delay(attempt, retry_after))

    # -- text / vision (Chat Completions API) --------------------------------
    @staticmethod
    def _messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Groq chat completions accept the standard OpenAI message roles (system/user/assistant)."""
        return [dict(m) for m in messages]

    @staticmethod
    def _response_text(resp: Any) -> str | None:
        """Extract the visible text from a Groq ChatCompletion."""
        choices = getattr(resp, "choices", None) or []
        if not choices:
            return None
        message = getattr(choices[0], "message", None)
        content = getattr(message, "content", None) if message is not None else None
        return content if isinstance(content, str) else None

    @staticmethod
    def _budget_exhausted(resp: Any) -> bool:
        """True when a chat completion stopped at the token limit without producing visible text."""
        choices = getattr(resp, "choices", None) or []
        finish_reason = getattr(choices[0], "finish_reason", None) if choices else None
        if finish_reason != "length":
            return False
        text = GroqClient._response_text(resp)
        return not (isinstance(text, str) and text.strip())

    def respond(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        retries: int = 2,
        timeout: float | None = None,
        temperature: float | None = 0.0,
        max_tokens: int | None = None,
    ) -> dict[str, Any]:
        """Groq chat completion (``POST /chat/completions``); returns text, request id and usage."""
        sdk = self._sdk().with_options(timeout=timeout or self._timeout, max_retries=0)
        params: dict[str, Any] = {"messages": self._messages(messages)}
        if temperature is not None:
            params["temperature"] = temperature
        if max_tokens:
            params["max_completion_tokens"] = max_tokens
        resp = self._call(model, retries, lambda: sdk.chat.completions.create(model=model, **params), params)
        if self._budget_exhausted(resp) and params.get("max_completion_tokens"):
            # Some Groq models spend hidden reasoning tokens against the budget before producing visible text.
            params["max_completion_tokens"] = min(
                int(params["max_completion_tokens"]) * REASONING_BUDGET_FACTOR, MAX_OUTPUT_TOKENS_CEILING)
            logger.info("groq response hit the token budget before any text; retrying once with %s", params["max_completion_tokens"])
            resp = self._call(model, retries, lambda: sdk.chat.completions.create(model=model, **params), params)
        text = self._response_text(resp)
        if not isinstance(text, str) or not text.strip():
            if self._budget_exhausted(resp):
                raise AIInvalidResponseError(
                    "Groq used the whole output token budget on reasoning and returned no text; raise the token limit",
                    provider=PROVIDER, model=model)
            raise AIInvalidResponseError("Groq returned an empty response", provider=PROVIDER, model=model)
        return {
            "text": text,
            "model": getattr(resp, "model", None) or model,
            "request_id": getattr(resp, "_request_id", None) or getattr(resp, "id", None),
            "usage": _usage(resp),
        }

    def vision_respond(
        self,
        model: str,
        prompt: str,
        image: bytes,
        image_type: str,
        *,
        retries: int = 2,
        timeout: float | None = None,
        max_tokens: int | None = None,
        instructions: str | None = None,
    ) -> dict[str, Any]:
        """Groq vision: an input image data URL inside a user message."""
        data_url = f"data:{image_type};base64,{base64.b64encode(image).decode('ascii')}"
        messages: list[dict[str, Any]] = []
        if instructions:
            messages.append({"role": "system", "content": instructions})
        messages.append({"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": data_url}},
        ]})
        return self.respond(model, messages, retries=retries, timeout=timeout, max_tokens=max_tokens)

    # -- voice (Groq audio) ------------------------------------------------
    def transcribe(
        self,
        model: str,
        filename: str,
        wav: bytes,
        *,
        retries: int = 2,
        timeout: float | None = None,
        mode: str = "PUSH_TO_TALK",
        language_bias: list[str] | None = None,
        keywords: list[str] | None = None,
        session_id: str | None = None,
    ) -> dict[str, Any]:
        """``POST /audio/transcriptions``: multipart ``file`` + ``model``; Groq audio JSON response."""
        self._require_key()
        data: dict[str, Any] = {"model": model, "response_format": "verbose_json"}
        if language_bias:
            data["language"] = language_bias[0]
        if keywords:
            data["prompt"] = " ".join(keywords)
        attempt = 0
        while True:
            err: AIError
            try:
                with httpx.Client(timeout=timeout or self._timeout, transport=self._transport) as client:
                    resp = client.post(
                        f"{self.base_url}/audio/transcriptions",
                        headers={"Authorization": f"Bearer {self._api_key}", "Accept": "application/json"},
                        data=data,
                        files={"file": (filename, wav, "audio/wav")},
                    )
                if resp.status_code < 400:
                    break
                try:
                    body = resp.json()
                except ValueError:
                    body = None
                err = self._classify_status(resp.status_code, model, body)
                retry_after = self._retry_after(resp.headers)
            except httpx.TimeoutException:
                err, retry_after = AITimeoutError("Groq request timed out", provider=PROVIDER, model=model), None
            except httpx.TransportError:
                err, retry_after = AIProviderUnavailableError("Groq could not be reached", provider=PROVIDER, model=model), None
            if not err.retryable or attempt >= retries:  # AIQuotaError is never retryable
                raise err
            attempt += 1
            self._sleep(self._delay(attempt, retry_after))
        try:
            body = resp.json()
        except ValueError as exc:
            raise AIInvalidResponseError("Groq returned a non-JSON transcription", provider=PROVIDER, model=model) from exc
        if isinstance(body, str):
            text, duration_ms, segments = body, None, []
        elif isinstance(body, dict):
            text = body.get("text")
            duration_ms = body.get("duration")
            segments = body.get("segments") or []
        else:
            text, duration_ms, segments = None, None, []
        if not isinstance(text, str):
            raise AIInvalidResponseError("Groq transcription has no text", provider=PROVIDER, model=model)
        turns = [
            {"turn_id": s.get("id"), "start_ms": round(float(s.get("start", 0)) * 1000),
             "end_ms": round(float(s.get("end", 0)) * 1000), "transcript": s.get("text"), "speaker": None}
            for s in segments if isinstance(s, dict)
        ]
        return {
            "text": text.strip(),
            "duration": duration_ms if isinstance(duration_ms, (int, float)) else None,
            "turns": turns,
            "model": model,
            "request_id": resp.headers.get("x-request-id"),
        }

    # -- catalogue ----------------------------------------------------------
    def list_models(self) -> set[str]:
        """Model ids enabled for this key's team (``GET /models``)."""
        sdk = self._sdk().with_options(max_retries=0)
        page = self._call(None, 1, lambda: sdk.models.list())
        return {m.id for m in getattr(page, "data", []) if getattr(m, "id", None)}

    def _classify_status(self, status: int, model: str | None, body: Any = None) -> AIError:
        """Map a Groq HTTP status (and the documented error ``type``/``code``) to a typed, sanitized error."""
        kw = {"provider": PROVIDER, "model": model}
        err = body.get("error", body) if isinstance(body, dict) else {}
        etype = err.get("type") if isinstance(err, dict) else None
        if status == 401 or etype == "authentication_error":
            return AIAuthError("Groq rejected the configured GROQ_API_KEY", **kw)
        if status == 402 or etype == "billing_error":
            return AIQuotaError("Groq reports insufficient credits or no billing configured (HTTP 402)", **kw)
        if status == 403:
            return AIModelUnavailableError("the API key lacks permission for this model or feature (HTTP 403)", **kw)
        if status == 404:
            return AIModelUnavailableError("Groq reports the model or endpoint is unavailable to this account (HTTP 404)", **kw)
        if status == 429:
            return AIRateLimitError("Groq rate limit reached", **kw)
        if status == 413:
            return AIPayloadTooLargeError("Groq rejected the payload as too large", **kw)
        if status in (400, 406, 422):
            return AIInvalidInputError("Groq rejected the request as invalid", **kw)
        if status == 408:
            return AITimeoutError("Groq request timed out", **kw)
        if status >= 500:
            return AIProviderUnavailableError(f"Groq is unavailable (HTTP {status})", **kw)
        return AIInvalidResponseError(f"Groq returned unexpected HTTP {status}", **kw)

    def _retry_after(self, headers: Any) -> float | None:
        try:
            return float(headers.get("retry-after")) if headers is not None and headers.get("retry-after") else None
        except (TypeError, ValueError):
            return None


def _error_param(body: Any) -> str | None:
    err = body.get("error", body) if isinstance(body, dict) else None
    param = err.get("param") if isinstance(err, dict) else None
    return param if isinstance(param, str) else None


def _usage(resp: Any) -> dict[str, Any] | None:
    usage = getattr(resp, "usage", None)
    if usage is None:
        return None
    dump = getattr(usage, "model_dump", None)
    out = dump() if callable(dump) else usage
    return out if isinstance(out, dict) else None


def _event_dict(event: Any) -> Any:
    """Hand the parser plain attribute objects regardless of whether the SDK or a test produced the event."""
    if isinstance(event, dict):
        return SimpleNamespace(**event)
    return event
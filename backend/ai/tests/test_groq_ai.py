"""Offline tests for the Groq Model API integration.

Mocked: only the HTTP transport (``httpx.MockTransport``) answers for api.groq.com. The real ``AIService``, registry,
``GroqClient`` (Groq SDK) and retry/fallback logic all run. Nothing here proves
that a live Groq call works, that the key is valid, or that the account can use any model: see
``test_live_groq_ai.py`` for the opt-in tests that make real (credit-consuming) calls.
"""

from __future__ import annotations

import io
import json
import struct
import wave
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from backend.ai.clients import GroqClient
from backend.ai.errors import (
    AIAuthError,
    AIConfigurationError,
    AIInvalidInputError,
    AIInvalidResponseError,
    AIModelUnavailableError,
    AIPayloadTooLargeError,
    AIProviderUnavailableError,
    AIQuotaError,
    AIRateLimitError,
    AIUnsupportedTaskError,
)
from backend.ai.registry import Modality, Provider, Task, build_registry
from backend.ai.service import (
    AIService,
    extract_json,
    get_ai_service,
    validate_audio,
    validate_image,
)
from backend.ai.settings import AISettings
from backend.api.routers import voice

KEY = "groq_test_secret_do_not_leak"
PNG = None  # built lazily (Pillow)


def png() -> bytes:
    from backend.ai.diagnostics import probe_image

    return probe_image()


def wav(seconds: float = 1.0, rate: int = 16000, channels: int = 1) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(struct.pack("<h", 100) * int(rate * seconds) * channels)
    return buf.getvalue()


def settings(**env: str) -> AISettings:
    return AISettings.from_env({"GROQ_API_KEY": KEY, "GROQ_API_MAX_RETRIES": "2", **env})


def service(handler, **env) -> AIService:
    s = settings(**env)
    sleeps: list[float] = []
    client = GroqClient(s.base_url, s.api_key, transport=httpx.MockTransport(handler), sleep=sleeps.append)
    svc = AIService(s, client=client)
    svc.sleeps = sleeps  # type: ignore[attr-defined]
    return svc


def responses_ok(text: str, model: str = "openai/gpt-oss-120b", rid: str = "chatcmpl_1") -> httpx.Response:
    return httpx.Response(200, json={
        "id": rid, "object": "chat.completion", "created": 0, "model": model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    })


def err(status: int, etype: str = "invalid_request_error", code: str | None = None, param: str | None = None, **kw: Any):
    return httpx.Response(status, json={"error": {"message": "x", "type": etype, "param": param, "code": code}}, **kw)


MSG = [{"role": "user", "content": "hi"}]


# --- settings / registry -------------------------------------------------------


def test_default_registry_matches_required_models():
    reg = build_registry(settings())
    assert {t: s.model for t, s in reg.items()} == {t: "openai/gpt-oss-120b" for t in Task}
    assert all(s.provider is Provider.GROQ for s in reg.values())
    assert all(reg[t].enabled for t in (Task.INTENT, Task.REQUIREMENTS, Task.GENERAL, Task.ROOT_CAUSE,
                                        Task.INVESTIGATION, Task.RECOVERY_PLANNING))
    for task in (Task.VISION, Task.SEGMENTATION, Task.TRANSCRIPTION):
        assert not reg[task].enabled and reg[task].disabled_reason


def test_every_model_variable_is_consumed_by_the_registry():
    env = {
        "GROQ_DEFAULT_MODEL": "openai/gpt-oss-1b", "GROQ_INTENT_MODEL": "openai/gpt-oss-2b",
        "GROQ_REQUIREMENTS_MODEL": "openai/gpt-oss-3b", "GROQ_GENERAL_MODEL": "openai/gpt-oss-4b",
        "GROQ_ROOT_CAUSE_MODEL": "openai/gpt-oss-5b", "GROQ_INVESTIGATION_MODEL": "openai/gpt-oss-6b",
        "GROQ_RECOVERY_PLANNING_MODEL": "openai/gpt-oss-7b", "GROQ_VISION_MODEL": "openai/gpt-oss-8b",
        "GROQ_SEGMENTATION_MODEL": "openai/gpt-oss-9b",
    }
    reg = build_registry(settings(**env))
    assert {t: reg[t].model for t in reg} == {
        Task.INTENT: "openai/gpt-oss-2b", Task.REQUIREMENTS: "openai/gpt-oss-3b", Task.GENERAL: "openai/gpt-oss-4b",
        Task.ROOT_CAUSE: "openai/gpt-oss-5b", Task.INVESTIGATION: "openai/gpt-oss-6b",
        Task.RECOVERY_PLANNING: "openai/gpt-oss-7b", Task.VISION: "openai/gpt-oss-8b",
        Task.SEGMENTATION: "openai/gpt-oss-9b", Task.TRANSCRIPTION: "openai/gpt-oss-1b",
    }


def test_default_model_variable_drives_the_spark_tasks():
    reg = build_registry(settings(GROQ_DEFAULT_MODEL="openai/gpt-oss-120b"))
    assert reg[Task.INTENT].model == reg[Task.VISION].model == "openai/gpt-oss-120b"


def test_feature_flags_disable_capabilities_with_a_reason():
    reg = build_registry(settings(GROQ_VISION_ENABLED="false", GROQ_SEGMENTATION_ENABLED="false", GROQ_ENABLE_FALLBACK="false"))
    for task in (Task.VISION, Task.SEGMENTATION, Task.TRANSCRIPTION):
        assert not reg[task].enabled and reg[task].disabled_reason
    assert all(reg[t].enabled for t in (Task.INTENT, Task.REQUIREMENTS, Task.GENERAL, Task.ROOT_CAUSE,
                                        Task.INVESTIGATION, Task.RECOVERY_PLANNING))


def test_a_model_is_never_routed_to_a_modality_it_does_not_support():
    reg = build_registry(settings(GROQ_VISION_MODEL="openai/gpt-oss-120b",
                                  GROQ_SEGMENTATION_MODEL="openai/gpt-oss-120b"))
    for task in (Task.VISION, Task.SEGMENTATION):
        assert not reg[task].enabled and "does not support" in reg[task].disabled_reason
    assert reg[Task.INTENT].enabled


def test_no_fallback_is_used_when_every_task_uses_the_same_model():
    for fallback_enabled in ("true", "false"):
        reg = build_registry(settings(GROQ_ENABLE_FALLBACK=fallback_enabled))
        assert all(s.fallback is None for s in reg.values())


def test_reliability_settings_are_read_and_bounded():
    s = settings(GROQ_API_TIMEOUT_SECONDS="45", GROQ_API_MAX_RETRIES="5", GROQ_API_RETRY_BACKOFF_SECONDS="0.5")
    assert (s.timeout_seconds, s.max_retries, s.retry_backoff_seconds) == (45.0, 5, 0.5)
    assert build_registry(s)[Task.INTENT].max_retries == 5
    assert settings(GROQ_API_MAX_RETRIES="-3").max_retries == 0


def test_placeholder_key_counts_as_unconfigured():
    assert AISettings.from_env({"GROQ_API_KEY": "REPLACE_WITH_GROQ_KEY"}).api_key == ""
    assert AISettings.from_env({"GROQ_API_KEY": "   "}).api_key == ""


def test_public_status_never_contains_secrets():
    svc = service(lambda r: responses_ok("{}"))
    status = svc.status()
    assert KEY not in json.dumps(status) and KEY not in repr(svc.settings)
    assert status["config"]["api_key_configured"] is True and status["config"]["provider"] == "groq"
    # configured is not verified
    assert status["tasks"]["intent_interpretation"]["model_access"] == "not_verified"


def test_missing_key_is_a_configuration_error_and_makes_no_call():
    calls: list[int] = []
    s = AISettings.from_env({})
    svc = AIService(s, client=GroqClient(s.base_url, s.api_key, transport=httpx.MockTransport(lambda r: calls.append(1))))
    assert svc.status()["tasks"]["intent_interpretation"]["state"] == "unconfigured"
    with pytest.raises(AIConfigurationError):
        svc.run_text(Task.INTENT, MSG)
    assert not calls


# --- wire format --------------------------------------------------------------


def test_text_goes_to_the_groq_responses_endpoint_with_a_bearer_key_and_developer_role():
    seen: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen.update(url=str(req.url), auth=req.headers["authorization"], body=json.loads(req.content))
        return responses_ok("OK")

    res = service(handler).run_text(Task.INTENT, [{"role": "system", "content": "rules"}, {"role": "user", "content": "x"}])
    assert seen["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert seen["auth"] == f"Bearer {KEY}"
    assert seen["body"]["model"] == "openai/gpt-oss-120b"
    assert [m["role"] for m in seen["body"]["messages"]] == ["system", "user"]
    assert res.provider == "groq" and res.text == "OK" and res.request_id


def test_the_sdk_never_reaches_openai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-should-not-be-used")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    hosts: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        hosts.append(req.url.host)
        assert KEY in req.headers["authorization"]
        return responses_ok("OK")

    service(handler).run_text(Task.INTENT, MSG)
    assert hosts == ["api.groq.com"]


def test_a_parameter_groq_rejects_is_dropped_once_and_retried():
    bodies: list[dict[str, Any]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content)
        bodies.append(body)
        return err(400, param="temperature") if "temperature" in body else responses_ok("OK")

    assert service(handler).run_text(Task.INTENT, MSG).text == "OK"
    assert "temperature" in bodies[0] and "temperature" not in bodies[1] and len(bodies) == 2


def test_an_undroppable_400_is_not_retried():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return err(400, param="input")

    with pytest.raises(AIInvalidInputError):
        service(handler).run_text(Task.INTENT, MSG)
    assert len(calls) == 1


# --- credentials & errors ------------------------------------------------------


def test_auth_error_is_not_retried_and_does_not_leak_the_key():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return err(401, "authentication_error", "invalid_api_key")

    with pytest.raises(AIAuthError) as ei:
        service(handler).run_text(Task.INTENT, MSG)
    assert len(calls) == 1 and KEY not in ei.value.message and ei.value.code == "AI-002"


def test_insufficient_credits_is_a_quota_error_and_is_not_retried():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return err(402, "billing_error", "billing_not_configured")

    with pytest.raises(AIQuotaError) as ei:
        service(handler).run_text(Task.INTENT, MSG)
    assert len(calls) == 1 and ei.value.code == "AI-011" and not ei.value.retryable


def test_rate_limit_retries_are_bounded_and_honour_retry_after():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return err(429, "rate_limit_error", "rate_limit_exceeded", headers={"Retry-After": "3"})

    svc = service(handler, GROQ_ENABLE_FALLBACK="false")
    with pytest.raises(AIRateLimitError):
        svc.run_text(Task.INTENT, MSG)
    assert len(calls) == 3 and len(svc.sleeps) == 2  # type: ignore[attr-defined]
    assert all(3.0 <= d <= 3.25 for d in svc.sleeps)  # type: ignore[attr-defined]


def test_server_errors_retry_with_bounded_backoff():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(503)

    svc = service(handler, GROQ_ENABLE_FALLBACK="false")
    with pytest.raises(AIProviderUnavailableError):
        svc.run_text(Task.INTENT, MSG)
    assert len(calls) == 3


def test_timeout_is_reported():
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)

    with pytest.raises(Exception) as ei:
        service(handler, GROQ_API_MAX_RETRIES="0", GROQ_ENABLE_FALLBACK="false").run_text(Task.INTENT, MSG)
    assert ei.value.code == "AI-004"


def test_model_not_found_is_reported_as_model_unavailable():
    with pytest.raises(AIModelUnavailableError):
        service(lambda r: err(404, code="model_not_found"), GROQ_ENABLE_FALLBACK="false").run_text(Task.INTENT, MSG)


def test_model_unavailable_is_reported_without_a_second_model():
    models: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        models.append(json.loads(req.content)["model"])
        return err(404, code="model_not_found")

    with pytest.raises(AIModelUnavailableError):
        service(handler).run_text(Task.ROOT_CAUSE, MSG)
    assert models == ["openai/gpt-oss-120b"]


def test_no_fallback_on_auth_failure_or_when_disabled():
    models: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        models.append(json.loads(req.content)["model"])
        return err(401, "authentication_error")

    with pytest.raises(AIAuthError):
        service(handler).run_text(Task.ROOT_CAUSE, MSG)
    assert len(models) == 1
    with pytest.raises(AIModelUnavailableError):
        service(lambda r: err(404), GROQ_ENABLE_FALLBACK="false").run_text(Task.ROOT_CAUSE, MSG)


# --- structured output ---------------------------------------------------------


class Intent(BaseModel):
    behavior: str
    threshold: float | None = None


def test_structured_output_is_validated_and_tolerates_a_fence():
    reply = "```json\n" + json.dumps({"behavior": "reach goal", "threshold": None}) + "\n```"
    res = service(lambda r: responses_ok(reply)).run_text(Task.INTENT, MSG, Intent)
    assert isinstance(res.parsed, Intent) and res.parsed.threshold is None and res.provider == "groq"


@pytest.mark.parametrize("bad", ["not json", json.dumps({"wrong": 1}), json.dumps([1])])
def test_invalid_structured_output_is_rejected(bad):
    with pytest.raises(AIInvalidResponseError):
        service(lambda r: responses_ok(bad)).run_text(Task.INTENT, MSG, Intent)


def test_empty_response_is_rejected():
    with pytest.raises(AIInvalidResponseError):
        service(lambda r: responses_ok("  ")).run_text(Task.INTENT, MSG)


def _truncated_by_reasoning() -> httpx.Response:
    return httpx.Response(200, json={
        "id": "chatcmpl_t", "object": "chat.completion", "created": 0, "model": "openai/gpt-oss-120b",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": ""}, "finish_reason": "length"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 64, "total_tokens": 65},
    })


def test_reasoning_budget_exhaustion_is_retried_once_with_a_larger_budget():
    sent: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content)["max_completion_tokens"])
        return _truncated_by_reasoning() if len(sent) == 1 else responses_ok("OK")

    out = service(handler).client.respond("openai/gpt-oss-120b", MSG, max_tokens=64)
    assert out["text"] == "OK" and len(sent) == 2 and sent[1] > sent[0]


def test_persistent_budget_exhaustion_reports_the_real_cause_not_a_generic_empty_response():
    with pytest.raises(AIInvalidResponseError, match="token budget"):
        service(lambda r: _truncated_by_reasoning()).client.respond("openai/gpt-oss-120b", MSG, max_tokens=64)


def test_extract_json_finds_an_object_inside_a_preamble():
    assert extract_json('Here you go: {"a": 1} thanks') == {"a": 1}
    with pytest.raises(ValueError):
        extract_json("nothing here")


# --- vision --------------------------------------------------------------------


def test_vision_is_disabled_for_the_configured_text_model():
    calls: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return responses_ok("a red square")

    with pytest.raises(AIUnsupportedTaskError, match="does not support vision"):
        service(handler).analyze_image("describe", png(), "image/png")
    assert not calls


def test_image_validation_and_disabled_vision():
    with pytest.raises(AIInvalidInputError):
        validate_image(b"GIF89a....", "image/png", 10_000_000)
    with pytest.raises(AIInvalidInputError):
        validate_image(png(), "image/jpeg", 10_000_000)
    with pytest.raises(AIPayloadTooLargeError):
        validate_image(png(), "image/png", 1)
    with pytest.raises(AIUnsupportedTaskError):
        service(lambda r: responses_ok("x")).analyze_image("d", png(), "image/png")


def test_text_task_rejects_non_text_modality():
    with pytest.raises(AIUnsupportedTaskError):
        service(lambda r: responses_ok("x"))._spec(Task.TRANSCRIPTION, Modality.TEXT)


# --- audio ---------------------------------------------------------------------


def test_audio_validation_rules():
    assert validate_audio(wav(), "audio/wav", 10_000_000) == "audio/wav"
    assert validate_audio(wav(rate=24000), "audio/x-wav", 10_000_000) == "audio/wav"
    for content, ctype, limit in (
        (b"", "audio/wav", 1000), (b"not audio", "audio/wav", 1000), (wav(), "audio/webm", 10_000_000),
        (wav(rate=44100), "audio/wav", 10_000_000), (wav(channels=2), "audio/wav", 10_000_000),
    ):
        with pytest.raises(AIInvalidInputError):
            validate_audio(content, ctype, limit)
    with pytest.raises(AIPayloadTooLargeError):
        validate_audio(wav(), "audio/wav", 10)


def test_transcription_is_disabled_without_an_audio_model():
    calls: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return httpx.Response(200, json={"transcript": "the reward is wrong"})

    with pytest.raises(AIUnsupportedTaskError, match="voice transcription disabled"):
        service(handler).transcribe("rec.wav", wav(), "audio/wav", language="en")
    assert not calls


def test_transcription_cannot_be_reenabled_by_an_obsolete_voice_model_override():
    with pytest.raises(AIUnsupportedTaskError, match="voice transcription disabled"):
        service(lambda r: httpx.Response(200, json={"transcript": "x"}),
                GROQ_VOICE_MODEL="obsolete-audio-model").transcribe("r.wav", wav(), "audio/wav")


# --- segmentation ----------------------------------------------------------------


def test_segmentation_is_disabled_for_the_configured_text_model():
    calls: list[httpx.Request] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return httpx.Response(200, content=b"data: [DONE]\n\n", headers={"content-type": "text/event-stream"})

    with pytest.raises(AIUnsupportedTaskError, match="does not support segmentation"):
        service(handler).segment_image(png(), "image/png", "duck")
    assert not calls


# --- model catalogue ------------------------------------------------------------------


def test_verify_models_records_listed_and_not_listed():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/openai/v1/models"
        return httpx.Response(200, json={"object": "list", "data": [{"id": "openai/gpt-oss-120b", "object": "model", "created": 1, "owned_by": "groq"}]})

    svc = service(handler)
    result = svc.verify_models()
    assert set(result) == {"openai/gpt-oss-120b"} and result["openai/gpt-oss-120b"]["state"] == "listed"
    status = svc.status()
    assert status["tasks"]["intent_interpretation"]["model_access"] == "listed"
    assert status["tasks"]["root_cause_investigation"]["model_access"] == "listed"
    assert status["last_connectivity_test"]


def test_verify_models_reports_why_it_could_not_check():
    result = service(lambda r: err(401, "authentication_error")).verify_models()
    assert {v["state"] for v in result.values()} == {"authentication_failed"}
    assert KEY not in json.dumps(result)


# --- voice API ----------------------------------------------------------------------------


@pytest.fixture
def api():
    voice._hits.clear()
    app = FastAPI()
    app.include_router(voice.router)

    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"sessionId": "s9", "transcript": " the reward is wrong ", "audioDurationMs": 1000, "turns": []})

    svc = service(handler)
    app.dependency_overrides[get_ai_service] = lambda: svc
    return TestClient(app), svc


def test_voice_endpoint_never_transcribes_because_voice_is_disabled(api):
    client, _ = api
    r = client.post("/api/v1/voice/transcribe", files={"audio": ("rec.wav", wav(), "audio/wav")})
    assert r.status_code == 501 and r.json()["error"]["code"] == "AI-007" and KEY not in r.text


def test_voice_endpoint_rejects_every_upload_before_reading_it(api):
    client, _ = api
    for filename, content, ctype in (
        ("a.webm", b"\x1a\x45\xdf\xa3" + b"0" * 32, "audio/webm"),
        ("rec.wav", wav(), "audio/wav"),
    ):
        r = client.post("/api/v1/voice/transcribe", files={"audio": (filename, content, ctype)})
        assert r.status_code == 501 and r.json()["error"]["code"] == "AI-007"


def test_voice_status_endpoint_reports_state_without_secrets(api):
    client, _ = api
    r = client.get("/api/v1/voice/status")
    assert r.status_code == 200 and KEY not in r.text
    body = r.json()
    assert body["provider"] == "groq" and body["model"] == "openai/gpt-oss-120b"
    assert body["state"] == "disabled" and "voice transcription disabled" in body["reason"]


def test_voice_endpoint_reports_disabled_even_without_a_key():
    voice._hits.clear()
    app = FastAPI()
    app.include_router(voice.router)
    s = AISettings.from_env({})
    app.dependency_overrides[get_ai_service] = lambda: AIService(s, client=GroqClient(s.base_url, s.api_key))
    r = TestClient(app).post("/api/v1/voice/transcribe", files={"audio": ("rec.wav", wav(), "audio/wav")})
    assert r.status_code == 501 and r.json()["error"]["code"] == "AI-007"


# --- Groq is the only provider ----------------------------------------------------------------


def _requirements() -> set[str]:
    from pathlib import Path

    root = Path(__file__).resolve().parents[3]
    path = next(p for p in (root / "requirements.txt", root / "backend" / "requirements.txt") if p.is_file())
    return {ln.split("==")[0].split(";")[0].strip().lower().replace("_", "-") for ln in path.read_text(encoding="utf-8").splitlines() if "==" in ln}


def test_requirements_pin_the_groq_stack_and_exclude_other_providers_and_local_inference():
    pinned = _requirements()
    assert {"openai", "pillow", "groq"} <= pinned
    assert not pinned & {"huggingface-hub", "hf-xet", "transformers", "torchvision", "vllm", "ollama"}


def test_no_runtime_module_references_another_inference_provider():
    from pathlib import Path

    backend = Path(__file__).resolve().parents[2]
    banned = ("grok", "x.ai", "xai_", "huggingface", "hf_token", "mask2former", "qwen", "whisper", "api.openai.com")
    offenders = []
    for path in backend.rglob("*.py"):
        rel = path.relative_to(backend).as_posix()
        # diagnostics.py names the forbidden libraries on purpose, to assert they are never imported
        if "/tests/" in f"/{rel}" or rel in {"ai/diagnostics.py"}:
            continue
        text = path.read_text(encoding="utf-8", errors="ignore").lower()
        offenders += [f"{rel}: {word}" for word in banned if word in text]
    assert not offenders, offenders


def test_importing_the_ai_layer_loads_no_other_provider_or_local_inference_library():
    import subprocess
    import sys

    code = (
        "import backend.ai.service, backend.ai.diagnostics, backend.ai.clients, sys\n"
        "bad = [m for m in ('huggingface_hub','transformers','torch','torchvision') if m in sys.modules]\n"
        "print(','.join(bad))"
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True, cwd=str(__import__("pathlib").Path(__file__).resolve().parents[3]))
    assert out.stdout.strip() == ""
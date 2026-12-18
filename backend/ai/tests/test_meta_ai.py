"""Offline tests for the Groq Model API integration.

Mocked: only the HTTP transport (``httpx.MockTransport``) answers for api.groq.com. The real ``AIService``, registry,
``GroqClient`` (Groq SDK), retry/fallback logic and the official ``meta-sam-parser`` all run. Nothing here proves
that a live Groq call works, that the key is valid, or that the account can use any model: see
``test_live_groq_ai.py`` for the opt-in tests that make real (credit-consuming) calls.
"""

from __future__ import annotations

import base64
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
from backend.ai.service import AIService, extract_json, get_ai_service, validate_audio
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


def responses_ok(text: str, model: str = "llama-3.1-70b-versatile", rid: str = "resp_1") -> httpx.Response:
    return httpx.Response(200, json={
        "id": rid, "object": "response", "created_at": 0, "model": model, "status": "completed",
        "output": [{"type": "message", "id": "m", "role": "assistant", "status": "completed",
                    "content": [{"type": "output_text", "text": text, "annotations": []}]}],
        "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
    })


def err(status: int, etype: str = "invalid_request_error", code: str | None = None, param: str | None = None, **kw: Any):
    return httpx.Response(status, json={"error": {"message": "x", "type": etype, "param": param, "code": code}}, **kw)


MSG = [{"role": "user", "content": "hi"}]


# --- settings / registry -------------------------------------------------------


def test_default_registry_matches_required_models():
    reg = build_registry(settings())
    for task in (Task.INTENT, Task.REQUIREMENTS, Task.GENERAL, Task.VISION):
        assert reg[task].model == "llama-3.1-70b-versatile"
    for task in (Task.ROOT_CAUSE, Task.INVESTIGATION, Task.RECOVERY_PLANNING):
        assert reg[task].model == "llama-3.1-70b-versatile" and reg[task].preview
    assert reg[Task.TRANSCRIPTION].model == "whisper-large-v3-turbo"
    assert reg[Task.SEGMENTATION].model == "llama-3.1-70b-versatile"
    assert all(s.provider is Provider.GROQ and s.enabled for s in reg.values())


def test_every_model_variable_is_consumed_by_the_registry():
    env = {
        "GROQ_INTENT_MODEL": "llama-3.1-70b-versatile", "GROQ_REQUIREMENTS_MODEL": "llama-3.1-70b-versatile", "GROQ_GENERAL_MODEL": "llama-3.1-70b-versatile",
        "GROQ_ROOT_CAUSE_MODEL": "llama-3.1-70b-versatile", "GROQ_INVESTIGATION_MODEL": "llama-3.1-70b-versatile",
        "GROQ_RECOVERY_PLANNING_MODEL": "llama-3.1-70b-versatile", "GROQ_VISION_MODEL": "llama-3.1-70b-versatile",
        "GROQ_VOICE_MODEL": "whisper-large-v3-turbo", "GROQ_SEGMENTATION_MODEL": "llama-3.1-70b-versatile",
    }
    reg = build_registry(settings(**env))
    got = {t: reg[t].model for t in reg}
    assert got == {
        Task.INTENT: "llama-3.1-70b-versatile", Task.REQUIREMENTS: "llama-3.1-70b-versatile", Task.GENERAL: "llama-3.1-70b-versatile",
        Task.ROOT_CAUSE: "llama-3.1-70b-versatile", Task.INVESTIGATION: "llama-3.1-70b-versatile", Task.RECOVERY_PLANNING: "llama-3.1-70b-versatile",
        Task.VISION: "llama-3.1-70b-versatile", Task.TRANSCRIPTION: "mixtral-8x7b-32768",
        Task.SEGMENTATION: "llama-3.1-70b-versatile",
    }


def test_default_model_variable_drives_the_spark_tasks():
    reg = build_registry(settings(GROQ_DEFAULT_MODEL="llama-3.1-70b-versatile"))
    assert reg[Task.INTENT].model == reg[Task.VISION].model == "llama-3.1-70b-versatile"


def test_feature_flags_disable_capabilities_with_a_reason():
    reg = build_registry(settings(GROQ_VISION_ENABLED="false",
                                  GROQ_VOICE_ENABLED="false", GROQ_SEGMENTATION_ENABLED="false", GROQ_ENABLE_FALLBACK="false"))
    for task in (Task.VISION, Task.TRANSCRIPTION, Task.SEGMENTATION, Task.ROOT_CAUSE,
                 Task.INVESTIGATION, Task.RECOVERY_PLANNING):
        assert not reg[task].enabled and reg[task].disabled_reason
    assert reg[Task.INTENT].enabled  # Spark is unaffected by the Wonder switch


def test_a_model_is_never_routed_to_a_modality_it_does_not_support():
    reg = build_registry(settings(GROQ_VISION_MODEL="mixtral-8x7b-32768", GROQ_SEGMENTATION_MODEL="muse-voice-transcribe-1.0",
                                  GROQ_INTENT_MODEL="muse-voice-transcribe-1.0"))
    for task in (Task.VISION, Task.SEGMENTATION, Task.INTENT):
        assert not reg[task].enabled and "does not support" in reg[task].disabled_reason


def test_fallbacks_are_only_spark_to_spark_and_toggleable():
    reg = build_registry(settings())
    assert reg[Task.ROOT_CAUSE].fallback is Task.INTENT
    assert reg[Task.INTENT].fallback is None and reg[Task.TRANSCRIPTION].fallback is None and reg[Task.SEGMENTATION].fallback is None
    assert build_registry(settings(GROQ_ENABLE_FALLBACK="false"))[Task.ROOT_CAUSE].fallback is None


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
    assert seen["url"] == "https://api.groq.com/openai/v1/responses"
    assert seen["auth"] == f"Bearer {KEY}"
    assert seen["body"]["model"] == "llama-3.1-70b-versatile"
    assert [m["role"] for m in seen["body"]["input"]] == ["developer", "user"]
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


def test_wonder_falls_back_to_spark_and_the_fallback_is_recorded():
    models: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        model = json.loads(req.content)["model"]
        models.append(model)
        return err(404, code="model_not_found") if model == "llama-3.1-70b-versatile" else responses_ok("ok", model)

    res = service(handler).run_text(Task.ROOT_CAUSE, MSG)
    assert models == ["llama-3.1-70b-versatile", "llama-3.1-70b-versatile"]
    assert res.fallback_used and res.model == "llama-3.1-70b-versatile"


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
        "id": "resp_t", "object": "response", "created_at": 0, "model": "llama-3.1-70b-versatile", "status": "incomplete",
        "incomplete_details": {"reason": "max_output_tokens"},
        "output": [{"type": "reasoning", "id": "r", "summary": []}],
        "usage": {"input_tokens": 1, "output_tokens": 64, "total_tokens": 65},
    })


def test_reasoning_budget_exhaustion_is_retried_once_with_a_larger_budget():
    sent: list[int] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content)["max_output_tokens"])
        return _truncated_by_reasoning() if len(sent) == 1 else responses_ok("OK")

    out = service(handler).client.respond("llama-3.1-70b-versatile", MSG, max_tokens=64)
    assert out["text"] == "OK" and len(sent) == 2 and sent[1] > sent[0]


def test_persistent_budget_exhaustion_reports_the_real_cause_not_a_generic_empty_response():
    with pytest.raises(AIInvalidResponseError, match="token budget"):
        service(lambda r: _truncated_by_reasoning()).client.respond("llama-3.1-70b-versatile", MSG, max_tokens=64)


def test_extract_json_finds_an_object_inside_a_preamble():
    assert extract_json('Here you go: {"a": 1} thanks') == {"a": 1}
    with pytest.raises(ValueError):
        extract_json("nothing here")


# --- vision --------------------------------------------------------------------


def test_vision_sends_an_input_image_data_url_to_groq_spark():
    seen: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen.update(json.loads(req.content))
        return responses_ok("a red square")

    res = service(handler).analyze_image("describe", png(), "image/png")
    parts = seen["input"][-1]["content"]
    assert seen["model"] == "llama-3.1-70b-versatile" and [p["type"] for p in parts] == ["input_text", "input_image"]
    assert parts[1]["image_url"].startswith("data:image/png;base64,") and res.text == "a red square"


def test_image_validation_and_disabled_vision():
    svc = service(lambda r: responses_ok("x"))
    with pytest.raises(AIInvalidInputError):
        svc.analyze_image("d", b"GIF89a....", "image/png")
    with pytest.raises(AIInvalidInputError):
        svc.analyze_image("d", png(), "image/jpeg")  # declared type must match content
    with pytest.raises(AIUnsupportedTaskError):
        service(lambda r: responses_ok("x"), GROQ_VISION_ENABLED="false").analyze_image("d", png(), "image/png")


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


def test_transcription_posts_multipart_request_and_audio_parts():
    seen: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen.update(path=req.url.path, auth=req.headers["authorization"], ctype=req.headers["content-type"], body=req.content)
        return httpx.Response(200, json={
            "sessionId": "s1", "transcript": " the reward is wrong ", "audioDurationMs": 2500,
            "turns": [{"turnId": 1, "startMs": 0, "endMs": 2400, "transcript": "the reward is wrong", "speaker": "A"}]})

    out = service(handler).transcribe("rec.wav", wav(), "audio/wav", language="en")
    assert seen["path"] == "/v1/audio/transcribe" and seen["auth"] == f"Bearer {KEY}" and seen["ctype"].startswith("multipart/form-data")
    body = seen["body"]
    assert b'name="request"' in body and b'"audioEncoding": "WAV"' in body and b"whisper-large-v3-turbo" in body
    assert b'"languageBias": ["English"]' in body and b'name="audio"' in body and b"RIFF" in body
    assert out["text"] == "the reward is wrong" and out["duration"] == 2.5 and out["turns"][0]["speaker"] == "A"
    assert out["provider"] == "groq" and out["request_id"] == "s1"


def test_transcription_errors_are_typed_and_empty_speech_is_reported():
    with pytest.raises(AIInvalidInputError):
        service(lambda r: httpx.Response(200, json={"transcript": "", "turns": [], "audioDurationMs": 10})).transcribe(
            "r.wav", wav(), "audio/wav")
    with pytest.raises(AIPayloadTooLargeError):
        service(lambda r: err(413)).transcribe("r.wav", wav(), "audio/wav")
    with pytest.raises(AIQuotaError):
        service(lambda r: err(402, "billing_error")).transcribe("r.wav", wav(), "audio/wav")
    with pytest.raises(AIInvalidResponseError):
        service(lambda r: httpx.Response(200, json={"turns": []})).transcribe("r.wav", wav(), "audio/wav")


# --- SAM segmentation --------------------------------------------------------------


def sse(events: list[dict[str, Any]]) -> httpx.Response:
    body = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events) + "data: [DONE]\n\n"
    return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})


def sam_line(w: int = 8, h: int = 6) -> str:
    from meta_sam_parser._mask_codec import (
        _encode_raster,  # test-only fixture encoder from the official package
    )

    raster = bytes(1 if 2 <= x < 6 and 1 <= y < 5 else 0 for y in range(h) for x in range(w))
    return f"<0f>0<|box;x1=10;y1=20;x2=18;y2=26;w=64;h=48;c=0.9|><|mask;x=0;y=0;data={h},{w},{_encode_raster(raster, w, h)};c=0.9|>"


def sam_events(line: str | None) -> list[dict[str, Any]]:
    base = {"item_id": "msg_1", "output_index": 0, "content_index": 0, "sequence_number": 0}
    events: list[dict[str, Any]] = [{"type": "response.created", "response": {"id": "r", "status": "in_progress"}, "sequence_number": 0}]
    if line is not None:
        events.append({"type": "response.output_text.delta", "delta": line, **base})
        events.append({"type": "response.output_text.done", "text": line, **base})
    events.append({"type": "response.completed", "response": {"id": "r", "status": "completed"}, "sequence_number": 9})
    return events


def test_sam_returns_decoded_boxes_and_masks_from_the_official_parser():
    seen: dict[str, Any] = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen.update(path=req.url.path, body=json.loads(req.content))
        return sse(sam_events(sam_line()))

    out = service(handler).segment_image(png(), "image/png", "red square")
    assert seen["path"] == "/v1/responses" and seen["body"]["model"] == "llama-3.1-70b-versatile" and seen["body"]["stream"] is True
    content = seen["body"]["input"][0]["content"]
    assert content[0] == {"type": "input_text", "text": "red square"} and content[1]["type"] == "input_image"
    assert out["count"] == 1 and out["model"] == "llama-3.1-70b-versatile" and out["cached"] is False
    box, mask = out["boxes"][0], out["masks"][0]
    # the wire carries inclusive corners; the official parser reports half-open right/bottom edges (x2/y2 exclusive)
    assert (box["x1"], box["y1"], box["x2"], box["y2"]) == (10, 20, 19, 27) and box["confidence"] == pytest.approx(0.9)
    assert (mask["width"], mask["height"], mask["foreground_pixels"]) == (8, 6, 16)
    from PIL import Image

    img = Image.open(io.BytesIO(base64.b64decode(mask["mask_png_base64"])))
    assert img.size == (8, 6) and img.getpixel((3, 2)) == 255 and img.getpixel((0, 0)) == 0


def test_sam_zero_matches_is_a_valid_empty_result_not_an_error():
    out = service(lambda r: sse(sam_events(None))).segment_image(png(), "image/png", "unicorn")
    assert out["count"] == 0 and out["boxes"] == [] and out["masks"] == []


def test_sam_api_failure_is_never_an_empty_success():
    with pytest.raises(AIQuotaError):
        service(lambda r: err(402, "billing_error")).segment_image(png(), "image/png", "duck")
    with pytest.raises(AIModelUnavailableError):
        service(lambda r: err(404, code="model_not_found")).segment_image(png(), "image/png", "duck")
    truncated = sam_events(sam_line())[:-1]  # stream ends without response.completed
    with pytest.raises(AIInvalidResponseError):
        service(lambda r: sse(sam_events(None)[:1])).segment_image(png(), "image/png", "duck")  # no text, never completed
    with pytest.raises(AIInvalidResponseError):
        service(lambda r: sse(truncated)).segment_image(png(), "image/png", "duck")


def test_sam_identical_requests_are_served_from_the_cache():
    calls: list[int] = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(1)
        return sse(sam_events(sam_line()))

    svc = service(handler)
    first = svc.segment_image(png(), "image/png", "Red Square")
    second = svc.segment_image(png(), "image/png", "red square")
    assert len(calls) == 1 and first["cached"] is False and second["cached"] is True
    svc.segment_image(png(), "image/png", "blue disc")
    assert len(calls) == 2


def test_sam_validates_the_concept_and_the_image():
    svc = service(lambda r: sse(sam_events(None)))
    for concept in ("", "  ", "x" * 200):
        with pytest.raises(AIInvalidInputError):
            svc.segment_image(png(), "image/png", concept)
    with pytest.raises(AIInvalidInputError):
        svc.segment_image(b"junk", "image/png", "duck")


# --- model catalogue ------------------------------------------------------------------


def test_verify_models_records_listed_and_not_listed():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/v1/models"
        return httpx.Response(200, json={"object": "list", "data": [{"id": "llama-3.1-70b-versatile", "object": "model", "created": 1, "owned_by": "groq"}]})

    svc = service(handler)
    result = svc.verify_models()
    assert result["llama-3.1-70b-versatile"]["state"] == "listed" and result["whisper-large-v3-turbo"]["state"] == "not_listed"
    status = svc.status()
    assert status["tasks"]["intent_interpretation"]["model_access"] == "listed" and status["last_connectivity_test"]
    assert status["tasks"]["root_cause_investigation"]["model_access"] == "not_listed"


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


def test_voice_endpoint_transcribes_wav_without_leaking_the_key(api):
    client, _ = api
    r = client.post("/api/v1/voice/transcribe", files={"audio": ("rec.wav", wav(), "audio/wav")})
    assert r.status_code == 200 and KEY not in r.text
    assert r.json()["text"] == "the reward is wrong" and r.json()["provider"] == "groq" and r.json()["model"] == "whisper-large-v3-turbo"


def test_voice_endpoint_rejects_non_wav_and_oversize_and_rate_limits(api):
    client, svc = api
    assert client.post("/api/v1/voice/transcribe", files={"audio": ("a.webm", b"\x1a\x45\xdf\xa3" + b"0" * 32, "audio/webm")}).status_code == 422
    svc.settings = settings(GROQ_MAX_AUDIO_BYTES="100")
    assert client.post("/api/v1/voice/transcribe", files={"audio": ("rec.wav", wav(), "audio/wav")}).status_code == 413
    voice._hits.clear()
    for _ in range(voice.RATE_LIMIT):
        client.post("/api/v1/voice/transcribe", files={"audio": ("a.wav", b"x", "audio/wav")})
    assert client.post("/api/v1/voice/transcribe", files={"audio": ("a.wav", b"x", "audio/wav")}).status_code == 429


def test_voice_status_endpoint_reports_state_without_secrets(api):
    client, _ = api
    r = client.get("/api/v1/voice/status")
    assert r.status_code == 200 and r.json()["model"] == "whisper-large-v3-turbo" and KEY not in r.text


def test_voice_endpoint_reports_a_missing_key_as_unavailable():
    voice._hits.clear()
    app = FastAPI()
    app.include_router(voice.router)
    s = AISettings.from_env({})
    app.dependency_overrides[get_ai_service] = lambda: AIService(s, client=GroqClient(s.base_url, s.api_key))
    r = TestClient(app).post("/api/v1/voice/transcribe", files={"audio": ("rec.wav", wav(), "audio/wav")})
    assert r.status_code == 503 and r.json()["error"]["code"] == "AI-001"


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
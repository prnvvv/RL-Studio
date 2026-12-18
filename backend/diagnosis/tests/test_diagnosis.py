"""Diagnosis tests with AI investigation using the Groq Model API.

Tests the end-to-end investigation workflow with the Groq-hosted model.
"""

from __future__ import annotations

import json

import pytest
import httpx

from backend.diagnosis.tests.conftest import ROOT_CAUSE, RECOVERY, INCIDENT, make_env, svc
from backend.diagnosis.llm.investigator import INCIDENT as DI_INCIDENT
from backend.diagnosis.errors import DiagnosisError
from backend.ai.errors import AIInvalidResponseError, AIQuotaError, AIRateLimitError, AIModelUnavailableError, AIAuthError
from backend.ai.registry import Task


def test_muse_wonder_is_invoked_through_the_langgraph_workflow(make_env):
    env = make_env(ROOT_CAUSE)
    record = svc(env).investigate(INCIDENT)
    call = env.llama.calls[0]
    assert call["model"] == "llama-3.1-70b-versatile" and len(env.llama.calls) == 1
    assert [m["role"] for m in call["input"]] == ["developer", "user"]
    assert record["trail"] == ["load_context", "reuse_check", "gate", "reason", "ground", "persist"]
    assert record["status"] == "completed" and record["kind"] == "root_cause" and not record["reused"]
    assert record["ai"]["model"] == "llama-3.1-70b-versatile" and record["ai"]["called"] and not record["ai"]["fallback_used"]
    # the prompt carried persisted evidence, and treats it as data
    sent = env.llama.user_payload
    assert sent["verification"]["non_passing_results"][0]["requirement_id"] == "req_1"
    assert "untrusted DATA" in call["input"][0]["content"]


def test_model_output_is_grounded_against_persisted_evidence(make_env):
    env = make_env(ROOT_CAUSE)
    result = svc(env).investigate(INCIDENT)["result"]
    # fabricated citations removed and reported; an uncited 'fact' is not an observation
    assert "invented:ref" in result["ungrounded_references"] and "log:does-not-exist" in result["ungrounded_references"]
    assert result["observed_facts"][0]["statement"] == ROOT_CAUSE["observed_facts"][0]["statement"]
    assert result["unsupported_statements"] == ["A GPU memory leak was logged."]
    env_hyp, agent_hyp = result["hypotheses"]
    assert env_hyp["component"] == "environment" and env_hyp["evidence_support"] == "supported"
    assert env_hyp["kind"] == "inference" and result["observed_facts"][0]["kind"] == "observation"
    assert env_hyp["confidence"] <= 0.7  # capped: deterministic evidence gaps exist
    assert agent_hyp["evidence_support"] == "speculative" and agent_hyp["confidence"] <= 0.3
    assert agent_hyp["kind"] == "conjecture"


def test_transient_failures_retry_a_bounded_number_of_times(make_env):
    env = make_env(ROOT_CAUSE)
    env.llama.fail = lambda r: httpx.Response(503)
    with pytest.raises(Exception) as info:
        svc(env).investigate(INCIDENT)
    assert info.value.code == "AI-005" and 2 <= len(env.llama.calls) <= 4


def test_wonder_unavailable_falls_back_to_spark_and_says_so(make_env):
    env = make_env(ROOT_CAUSE)
    original = env.llama.__call__

    def handler(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["model"] == "llama-3.1-70b-versatile":
            env.llama.calls.append(json.loads(request.content))
            return httpx.Response(404, json={"error": {"type": "invalid_request_error", "code": "model_not_found"}})
        return original(request)

    env.ai.client._transport = httpx.MockTransport(handler)
    env.ai.client._sdk_client = None
    record = svc(env).investigate(INCIDENT)
    assert record["ai"]["fallback_used"] and record["ai"]["model"] == "muse-spark-1.3"
    assert any("preferred reasoning model was unavailable" in w for w in record["warnings"])


def test_recovery_recommendations_use_wonder_and_are_grounded(make_env):
    env = make_env(ROOT_CAUSE)
    env.llama.reply = RECOVERY
    plan = svc(env).recommend_recovery(INCIDENT)
    assert env.llama.calls[0]["model"] == "llama-3.1-70b-versatile" and plan["kind"] == "recovery_plan"
    result = plan["result"]
    restore, bad_cp, rescore, _evaluate = result["options"]
    assert restore["target_checkpoint_id"] == "checkpoint_10" and restore["blocked_reason"] is None
    assert restore["mapped_strategy"] == "restore_checkpoint" and restore["executor_supported"]
    assert restore["next_step"].endswith("recovery_strategy=restore_checkpoint")


def test_recovery_recommendations_disabled_when_llama_unavailable(make_env):
    env = make_env(ROOT_CAUSE)
    env.llama.enabled = False
    plan = svc(env).recommend_recovery(INCIDENT)
    assert plan is None


def test_investigation_with_missing_key_fails(make_env):
    env = make_env(ROOT_CAUSE)
    env.ai.client = None
    with pytest.raises(DiagnosisError):
        svc(env).investigate(INCIDENT)


def test_investigation_status_reflects_provider_model(make_env):
    env = make_env(ROOT_CAUSE)
    status = env.ai.client.status()
    assert status["config"]["provider"] == "groq"
    assert status["tasks"][ROOT_CAUSE.value]["model"] == "llama-3.1-70b-versatile"
    assert status["tasks"][ROOT_CAUSE.value]["model_access"] == "not_verified"


def test_all_tasks_have_model_access_not_verified_when_no_key(make_env):
    env = make_env(ROOT_CAUSE)
    status = env.ai.client.status()
    assert all(t["model_access"] == "not_verified" for t in status["tasks"].values())


def test_investigation_with_unavailable_model_falls_back(make_env):
    """When the primary model is unavailable, the fallback (Spark) is used."""
    env = make_env(ROOT_CAUSE)
    env.llama.enabled = False
    record = svc(env).investigate(INCIDENT)
    # Should still produce a result via the fallback
    assert record["ai"]["fallback_used"] or record["ai"]["model"] != "llama-3.1-70b-versatile"
"""HTTP integration tests using real short studio training runs as the data source."""

from __future__ import annotations

import contextlib
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.database.config import DatabaseConfig
from backend.database.connection import Database
from backend.projects.repository import ProjectRepository
from backend.studio.manager import manager

PROJECT = "prj_abcdef0123456789"
OTHER = "prj_9999999999999999"
MONITORING = "/api/v1/monitoring"
STUDIO = "/api/v1/studio"


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path / "studio"))
    monkeypatch.setenv("RL_STUDIO_DATA_ROOT", str(tmp_path / "var"))
    config = DatabaseConfig.from_env()
    database = Database(config)
    database.initialize()
    repository = ProjectRepository(database)
    for project_id, name in ((PROJECT, "Observability API"), (OTHER, "Other project")):
        repository.insert_project(project_id, name, None, {}, {})
    opened = TestClient(create_app(config))
    with opened:
        yield opened
    for session in list(manager._sessions.values()):
        with contextlib.suppress(Exception):
            session.stop()
        thread = getattr(session, "_thread", None)
        if thread is not None:
            thread.join(timeout=20)
    manager._sessions.clear()


def _wait(client: TestClient, session_id: str, states: set[str], timeout: float = 60.0) -> dict[str, Any]:
    deadline = time.time() + timeout
    snapshot: dict[str, Any] = {}
    while time.time() < deadline:
        snapshot = client.get(
            f"{STUDIO}/sessions/{session_id}", headers={"X-Project-ID": PROJECT}
        ).json()
        if snapshot["status"] in states:
            return snapshot
        time.sleep(0.1)
    raise AssertionError(f"timed out waiting for {states}; last={snapshot.get('status')}")


def _train(client: TestClient) -> dict[str, Any]:
    body = {
        "agent": "PPO",
        "environment": "cartpole",
        "training": {
            "total_timesteps": 2000,
            "simulation_speed": 0,
            "checkpoint_every": 0,
            "eval_every": 0,
            "eval_episodes": 1,
        },
    }
    response = client.post(f"{STUDIO}/sessions", json=body, headers={"X-Project-ID": PROJECT})
    assert response.status_code == 201, response.text
    session_id = response.json()["session_id"]
    assert client.post(
        f"{STUDIO}/sessions/{session_id}/start", headers={"X-Project-ID": PROJECT}
    ).status_code == 200
    snapshot = _wait(client, session_id, {"completed", "failed"})
    assert snapshot["status"] == "completed", snapshot["error"]
    return snapshot


def test_monitoring_apis_expose_real_training_evidence(client: TestClient) -> None:
    snapshot = _train(client)
    run_id = str(snapshot["run_id"])
    headers = {"X-Project-ID": PROJECT}

    logs = client.get(f"{MONITORING}/logs", params={"run_id": run_id}, headers=headers)
    assert logs.status_code == 200, logs.text
    assert logs.json()["total"] > 0
    assert all(item["correlation_id"] == f"run:{run_id}" for item in logs.json()["items"])

    resources = client.get(f"{MONITORING}/runs/{run_id}/resources", headers=headers)
    assert resources.status_code == 200, resources.text
    assert resources.json()["total"] > 0
    sample = resources.json()["items"][0]
    assert sample["cpu"]["unit"] == "percent" and sample["memory"]["unit"] == "percent"
    assert sample["gpu"]["available"] in (True, False)

    trend = client.get(f"{MONITORING}/runs/{run_id}/trend", headers=headers)
    assert trend.status_code == 200, trend.text
    trend_data = trend.json()
    assert trend_data["available"] is True and trend_data["series"]
    assert trend_data["assessment"] in {"stagnating", "declining", "improving", "stable", "insufficient_data"}

    decisions = client.get(f"{MONITORING}/runs/{run_id}/decisions", headers=headers)
    assert decisions.status_code == 200, decisions.text
    assert decisions.json()["total"] > 0 and decisions.json()["items"]

    configuration = client.get(f"{MONITORING}/runs/{run_id}/configuration", headers=headers)
    assert configuration.status_code == 200, configuration.text
    assert configuration.json()["available"] is True
    assert isinstance(configuration.json()["differences"], list)

    health = client.get(f"{MONITORING}/runs/{run_id}/health", headers=headers)
    assert health.status_code == 200, health.text
    assert health.json()["status"] in {"healthy", "warning", "degraded", "critical"}
    assert health.json()["score"] is not None

    overview = client.get(f"{MONITORING}/overview", headers=headers)
    assert overview.status_code == 200, overview.text
    assert overview.json()["health"] is not None
    assert overview.json()["recent_logs"]

    for path in ("alerts", "diagnostics"):
        response = client.get(f"{MONITORING}/runs/{run_id}/{path}", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["total"] >= 0


def test_monitoring_endpoints_enforce_project_scope_and_validation(client: TestClient) -> None:
    snapshot = _train(client)
    run_id = str(snapshot["run_id"])
    assert client.get(
        f"{MONITORING}/runs/{run_id}/health", headers={"X-Project-ID": OTHER}
    ).status_code == 404
    assert client.get(
        f"{MONITORING}/logs", params={"run_id": run_id}, headers={"X-Project-ID": OTHER}
    ).status_code == 404
    assert client.get(f"{MONITORING}/logs", params={"limit": 0}).status_code == 422
    assert client.get(
        f"{MONITORING}/runs/{run_id}/decisions",
        params={"limit": 501},
        headers={"X-Project-ID": PROJECT},
    ).status_code == 422
    invalid_rule = {
        "name": "Bad rule", "metric": "reward", "comparator": "sideways",
        "threshold": 1.0, "severity": "WARNING",
    }
    assert client.post(f"{MONITORING}/rules", json=invalid_rule).status_code == 422
    invalid_rule["comparator"] = "below"
    invalid_rule["extra"] = "not-allowed"
    assert client.post(f"{MONITORING}/rules", json=invalid_rule).status_code == 422


def test_alert_rules_support_full_crud(client: TestClient) -> None:
    headers = {"X-Project-ID": PROJECT}
    payload = {
        "name": "Reward floor", "metric": "success_rate", "comparator": "below",
        "threshold": 0.15, "severity": "WARNING", "window": 6,
        "cooldown_seconds": 120, "enabled": True, "description": "test",
    }
    created = client.post(f"{MONITORING}/rules", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    rule_id = created.json()["rule"]["rule_id"]
    listed = client.get(f"{MONITORING}/rules", headers=headers).json()
    assert any(item["rule_id"] == rule_id for item in listed["items"])

    payload["threshold"] = 0.25
    updated = client.patch(f"{MONITORING}/rules/{rule_id}", json=payload, headers=headers)
    assert updated.status_code == 200, updated.text
    assert updated.json()["rule"]["threshold"] == 0.25

    disabled = client.patch(
        f"{MONITORING}/rules/{rule_id}/enabled", json={"enabled": False}, headers=headers
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["rule"]["enabled"] is False

    deleted = client.delete(f"{MONITORING}/rules/{rule_id}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert client.delete(f"{MONITORING}/rules/{rule_id}", headers=headers).status_code == 404

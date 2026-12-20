"""Unit and SQLite-integration tests for the shared observability service."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest

from backend.database.config import DatabaseConfig
from backend.database.connection import Database
from backend.database.migrations import MIGRATIONS
from backend.database.utils import to_iso, utc_now
from backend.observability.resources import sample_resources
from backend.observability.service import (
    ObservabilityService,
    configure,
    default_service,
)

PROJECT = "prj_0123456789abcdef"


def _ts(seconds_ago: float = 0) -> str:
    return to_iso(utc_now() - timedelta(seconds=seconds_ago))


@dataclass(frozen=True)
class FakeSnapshot:
    cpu_percent: float
    memory_percent: float
    memory_used_bytes: int
    memory_total_bytes: int
    gpu_available: bool
    gpu_count: int
    gpu_utilization_percent: float | None
    gpu_memory_percent: float | None
    source: str
    metadata: dict[str, Any]

    def as_row(self) -> dict[str, Any]:
        return {"cpu_percent": self.cpu_percent}


@pytest.fixture()
def database(tmp_path: Path) -> Database:
    config = DatabaseConfig.for_tests(tmp_path)
    database = Database(config)
    database.initialize()
    with database.write() as conn:
        conn.execute(
            "INSERT INTO projects(project_id, name, description, status, agent_json, environment_json, created_at, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (PROJECT, "Observability", None, "active", "{}", "{}", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO training_runs(run_id, project_id, status, created_at, updated_at) VALUES (?,?,?,?,?)",
            ("run_obs", PROJECT, "running", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"),
        )
    return database


def test_migration_8_installs_observability_tables(database: Database) -> None:
    assert MIGRATIONS[-1].version == 8
    assert MIGRATIONS[-1].name == "observability_logs_alerts_diagnostics"
    with database.read() as conn:
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
    assert {
        "observability_logs", "resource_samples", "alert_rules", "alerts", "diagnostic_reports"
    } <= tables


def test_logs_are_redacted_filtered_and_pageable(database: Database) -> None:
    service = ObservabilityService(database)
    older = _ts(4)
    newer = _ts(2)
    service.record_log(
        run_id="run_obs", level="warning", component="ENVIRONMENT", message="collision detected",
        details={"token": "secret-value", "collisions": 4}, timestamp=older,
    )
    service.record_log(
        run_id="run_obs", level="ERROR", component="TRAINING", message="step failed",
        details={"detail": "boom"}, timestamp=newer, stack_trace="Traceback...",
    )

    page = service.list_logs(project_id=PROJECT, severity="ERROR", limit=1)
    assert page["total"] == 1 and len(page["items"]) == 1
    assert page["items"][0]["stack_trace"] == "Traceback..."
    assert service.list_logs(project_id=PROJECT, q="collision")["total"] == 1
    assert service.list_logs(project_id=PROJECT, component="TRAINING")["total"] == 1
    assert service.list_logs(project_id=PROJECT, from_timestamp=newer)["total"] == 1
    assert service.list_logs(project_id="other")["total"] == 0
    redacted = service.list_logs(project_id=PROJECT, q="collision")["items"][0]["details"]
    assert redacted == {"token": "[redacted]", "collisions": 4}
    log_id = page["items"][0]["log_id"]
    assert service.get_log(log_id, PROJECT) is not None
    assert service.get_log(log_id, "other") is None


def test_gpu_sampling_is_opt_in_to_keep_the_training_loop_non_blocking(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RL_STUDIO_GPU_SAMPLER", raising=False)

    def forbidden_lookup(_executable: str) -> str:
        raise AssertionError("nvidia-smi must not be queried by default")

    monkeypatch.setattr("backend.observability.resources.shutil.which", forbidden_lookup)
    snapshot = sample_resources()
    assert snapshot.gpu_available is False
    assert snapshot.metadata["reason"] == "disabled_by_configuration"


def test_resource_samples_are_stored_with_honest_unavailable_gpu(database: Database, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RL_STUDIO_GPU_SAMPLER", "off")
    snapshot = sample_resources()
    assert snapshot.gpu_available is False
    assert snapshot.gpu_utilization_percent is None
    assert snapshot.metadata["reason"] == "disabled_by_configuration"
    service = ObservabilityService(database)
    service.record_resource("run_obs", FakeSnapshot(
        cpu_percent=12.5, memory_percent=30.0, memory_used_bytes=100, memory_total_bytes=1000,
        gpu_available=False, gpu_count=0, gpu_utilization_percent=None, gpu_memory_percent=None,
        source="process", metadata={"memory_source": "test"},
    ))
    page = service.list_resources("run_obs", PROJECT)
    assert page["total"] == 1
    item = page["items"][0]
    assert item["cpu"]["percent"] == 12.5
    assert item["gpu"] == {
        "available": False, "count": 0, "utilization_percent": None, "memory_percent": None, "unit": "percent"
    }


def test_alert_rules_are_configurable_and_deduped(database: Database) -> None:
    service = ObservabilityService(database)
    rule = service.save_rule(PROJECT, {
        "name": "Custom reward floor", "metric": "reward_flat_range", "comparator": "flat_range",
        "threshold": 10.0, "severity": "ERROR", "window": 4, "cooldown_seconds": 600,
        "enabled": True, "description": "test rule",
    })
    assert any(item["rule_id"] == rule["rule_id"] for item in service.list_rules(PROJECT))
    assert not any(item["rule_id"] == rule["rule_id"] for item in service.list_rules(None))
    fired = service.evaluate_episode(
        "run_obs", episode=4, reward=1.0, length=10, success_rate=1.0,
        rewards=[1.0, 1.0, 1.0, 1.0], lengths=[10, 10, 10, 10],
    )
    assert len(fired) == 1 and fired[0]["severity"] == "ERROR"
    again = service.evaluate_episode(
        "run_obs", episode=5, reward=1.0, length=10, success_rate=1.0,
        rewards=[1.0, 1.0, 1.0, 1.0], lengths=[10, 10, 10, 10],
    )
    assert again[0]["alert_id"] == fired[0]["alert_id"]
    page = service.list_alerts("run_obs", PROJECT)
    assert page["total"] == 1 and page["items"][0]["occurrences"] == 2
    assert service.list_alerts("run_obs", None)["total"] == 0
    assert service.delete_rule(PROJECT, rule["rule_id"]) is True


def test_failure_creates_diagnostic_with_evidence_and_causes(database: Database) -> None:
    service = ObservabilityService(database)
    report_id = service.record_failure(
        run_id="run_obs", error="RuntimeError: bad step", exception_type="RuntimeError",
        timestamp=_ts(1),
    )
    page = service.list_diagnostics("run_obs", PROJECT)
    assert page["total"] == 1
    report = page["items"][0]
    assert report["report_id"] == report_id
    assert report["status"] == "confirmed_failure"
    assert report["severity"] == "CRITICAL"
    assert report["evidence"][1]["message"] == "RuntimeError: bad step"
    assert report["causes"] and report["impact"]


def test_health_is_derived_from_recorded_run_state_and_alerts(database: Database) -> None:
    service = ObservabilityService(database)
    with database.write() as conn:
        conn.execute(
            "UPDATE training_runs SET status = 'failed', final_metrics_json = ? WHERE run_id = ?",
            ('{"success_rate": 0.05}', "run_obs"),
        )
    service.create_alert(
        run_id="run_obs",
        rule={"rule_id": "default:success_rate", "metric": "success_rate", "severity": "CRITICAL", "threshold": 0.2},
        value=0.05, message="Success rate below floor", evidence={"success_rate": 0.05},
    )
    health = service.assess_health("run_obs", PROJECT)
    assert health["status"] == "critical"
    assert health["score"] is not None and health["score"] < 45
    assert {check["name"] for check in health["checks"]} >= {"run_lifecycle", "agent_behaviour", "reward_trend"}
    assert service.assess_health("missing", PROJECT)["status"] == "unavailable"


def test_configuration_diff_reports_only_real_drift() -> None:
    differences = ObservabilityService.compare_configuration(
        {"agent": "PPO", "training": {"seed": 7}, "env_params": {"gravity": 9.8}},
        {"agent": "PPO", "training": {"seed": 11}, "env_params": {}},
    )
    assert {item["path"] for item in differences} == {"training.seed", "env_params.gravity"}
    assert ObservabilityService.compare_configuration({"agent": "PPO"}, {"agent": "PPO"}) == []


def test_configure_binds_the_shared_service(database: Database) -> None:
    configure(database)
    assert default_service().database is database

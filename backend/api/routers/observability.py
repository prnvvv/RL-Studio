"""Validated observability APIs: logs, resources, alerts, diagnostics and trends.

All records come from the existing training-history catalog, studio trajectory
store, or the shared observability service. Every route is mounted behind the
same project-scope dependency as the other run-owned routers.
"""

from __future__ import annotations

import statistics
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.observability.service import ObservabilityService
from backend.projects.scope import scope_of
from backend.studio.manager import manager
from backend.studio.session import store_path
from backend.studio.store import TrajectoryReader
from backend.training_history import TrainingHistory

router = APIRouter(prefix="/api/v1/monitoring", tags=["monitoring"])

RunIdPath = Annotated[str, Path(pattern=r"^[A-Za-z0-9_.:\-]{1,128}$")]
Severity = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]


class AlertRulePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_id: str | None = Field(default=None, max_length=80)
    name: str = Field(min_length=1, max_length=80)
    metric: str = Field(min_length=1, max_length=48)
    comparator: Literal["below", "above", "drop_fraction", "flat_range"]
    threshold: float
    severity: Severity
    window: int = Field(default=5, ge=2, le=50)
    cooldown_seconds: int = Field(default=300, ge=1, le=86_400)
    enabled: bool = True
    description: str = Field(default="", max_length=500)


class RuleEnablePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


def _service(request: Request) -> ObservabilityService:
    database = getattr(request.app.state, "database", None)
    if database is None:
        raise HTTPException(status_code=503, detail={"error": {"code": "unavailable", "message": "The application is not ready."}})
    return ObservabilityService(database)


def _scope(request: Request) -> str | None:
    return scope_of(request)


def _timestamp(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


@router.get("/overview")
def monitoring_overview(request: Request) -> dict[str, Any]:
    scope = _scope(request)
    service = _service(request)
    active = [
        {
            "session_id": s.get("session_id"),
            "run_id": s.get("run_id"),
            "status": s.get("status"),
            "name": s.get("name"),
            "agent": s.get("agent"),
            "environment": s.get("environment"),
        }
        for s in manager.list()
        if s.get("project_id") == scope and s.get("run_id")
    ]
    for item in active:
        item["health"] = service.assess_health(str(item["run_id"]), scope)
    return {
        "scope": scope,
        "active_runs": active,
        "health": active[0]["health"] if active else None,
        "recent_alerts": service.project_alerts(scope, limit=8)["items"],
        "recent_logs": service.list_logs(project_id=scope, limit=8)["items"],
    }


@router.get("/logs")
def list_logs(
    request: Request,
    severity: Severity | None = None,
    run_id: str | None = Query(default=None, max_length=128),
    experiment_id: str | None = Query(default=None, max_length=64),
    component: str | None = Query(default=None, max_length=64),
    event_type: str | None = Query(default=None, max_length=64),
    q: str | None = Query(default=None, max_length=120),
    from_timestamp: datetime | None = None,
    to_timestamp: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    return _service(request).list_logs(
        project_id=_scope(request), severity=severity, run_id=run_id,
        experiment_id=experiment_id, component=component, event_type=event_type, q=q,
        from_timestamp=_timestamp(from_timestamp), to_timestamp=_timestamp(to_timestamp),
        limit=limit, offset=offset,
    )


@router.get("/logs/{log_id}")
def get_log(log_id: str, request: Request) -> dict[str, Any]:
    log = _service(request).get_log(log_id, _scope(request))
    if log is None:
        raise HTTPException(status_code=404, detail={"error": {"code": "not_found", "message": "Log not found."}})
    return {"log": log}


@router.get("/rules")
def list_rules(request: Request) -> dict[str, Any]:
    rules = _service(request).list_rules(_scope(request))
    return {"total": len(rules), "items": rules}


@router.post("/rules", status_code=201)
def create_rule(request: Request, body: AlertRulePayload) -> dict[str, Any]:
    rule = _service(request).save_rule(_scope(request), body.model_dump())
    return {"rule": rule}


@router.patch("/rules/{rule_id}")
def update_rule(rule_id: str, request: Request, body: AlertRulePayload) -> dict[str, Any]:
    payload = body.model_dump()
    payload["rule_id"] = rule_id
    return {"rule": _service(request).save_rule(_scope(request), payload)}


@router.patch("/rules/{rule_id}/enabled")
def set_rule_enabled(rule_id: str, request: Request, body: RuleEnablePayload) -> dict[str, Any]:
    service = _service(request)
    scope = _scope(request)
    rule = next((r for r in service.list_rules(scope) if r["rule_id"] == rule_id), None)
    if rule is None:
        raise HTTPException(status_code=404, detail={"error": {"code": "not_found", "message": "Rule not found."}})
    payload = {**rule, "enabled": body.enabled}
    return {"rule": service.save_rule(scope, payload)}


@router.delete("/rules/{rule_id}")
def delete_rule(rule_id: str, request: Request) -> dict[str, Any]:
    deleted = _service(request).delete_rule(_scope(request), rule_id)
    if not deleted:
        raise HTTPException(status_code=404, detail={"error": {"code": "not_found", "message": "Rule not found."}})
    return {"deleted": rule_id}


@router.get("/runs/{run_id}/health")
def run_health(run_id: RunIdPath, request: Request) -> dict[str, Any]:
    return _service(request).assess_health(run_id, _scope(request))


@router.get("/runs/{run_id}/alerts")
def run_alerts(
    run_id: RunIdPath,
    request: Request,
    severity: Severity | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    return _service(request).list_alerts(run_id, _scope(request), severity=severity, limit=limit, offset=offset)


@router.get("/runs/{run_id}/resources")
def run_resources(
    run_id: RunIdPath,
    request: Request,
    limit: int = Query(default=200, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    return _service(request).list_resources(run_id, _scope(request), limit=limit, offset=offset)


@router.get("/runs/{run_id}/diagnostics")
def run_diagnostics(
    run_id: RunIdPath,
    request: Request,
    severity: Severity | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    return _service(request).list_diagnostics(run_id, _scope(request), severity=severity, limit=limit, offset=offset)


@router.get("/runs/{run_id}/configuration")
def run_configuration(run_id: RunIdPath, request: Request) -> dict[str, Any]:
    database = getattr(request.app.state, "database", None)
    stored = TrajectoryReader(store_path()).get_run(run_id)
    if stored is None or database is None:
        return {"run_id": run_id, "available": False, "differences": [], "expected": {}, "actual": {}}
    snapshots = TrainingHistory(database).snapshots(run_id)
    expected = {
        "agent": (snapshots.get("agent") or {}).get("agent"),
        "agent_params": (snapshots.get("agent") or {}).get("agent_params", {}),
        "environment": (snapshots.get("environment") or {}).get("environment"),
        "env_params": (snapshots.get("environment") or {}).get("env_params", {}),
        "training": snapshots.get("training") or {},
    }
    config = stored["config"]
    actual = {
        "agent": config.get("agent"),
        "agent_params": config.get("agent_params", {}),
        "environment": config.get("environment"),
        "env_params": config.get("env_params", {}),
        "training": config.get("training", {}),
    }
    return {
        "run_id": run_id,
        "available": True,
        "expected": expected,
        "actual": actual,
        "differences": _service(request).compare_configuration(expected, actual),
        "actual_environment_version": stored.get("environment_version"),
    }


@router.get("/runs/{run_id}/trend")
def run_trend(
    run_id: RunIdPath,
    request: Request,
    limit: int = Query(default=500, ge=10, le=2000),
) -> dict[str, Any]:
    stored = TrajectoryReader(store_path()).get_run(run_id)
    episodes = TrajectoryReader(store_path()).episodes(run_id, 0, limit) if stored else []
    rewards = [float(e["reward"]) for e in episodes if isinstance(e.get("reward"), (int, float))]
    lengths = [int(e["length"]) for e in episodes if isinstance(e.get("length"), (int, float))]
    rule_map = {r["metric"]: r for r in _service(request).list_rules(_scope(request))}
    flat_window = min(50, max(2, int(rule_map.get("reward_flat_range", {}).get("window", 10))))
    flat_threshold = float(rule_map.get("reward_flat_range", {}).get("threshold", 0.05))
    decline_window = min(50, max(2, int(rule_map.get("reward_drop_fraction", {}).get("window", 6))))
    decline_threshold = float(rule_map.get("reward_drop_fraction", {}).get("threshold", 0.35))
    flat = (
        max(rewards[-flat_window:]) - min(rewards[-flat_window:]) <= flat_threshold
        if len(rewards) >= flat_window else False
    )
    change: float | None = None
    if len(rewards) >= decline_window * 2:
        previous = statistics.fmean(rewards[-decline_window * 2:-decline_window])
        recent = statistics.fmean(rewards[-decline_window:])
        change = (recent - previous) / abs(previous) if previous else 0.0
    series = []
    window = 8
    for index, reward in enumerate(rewards):
        history = rewards[max(0, index - window + 1):index + 1]
        series.append({
            "episode": episodes[index].get("episode", index + 1),
            "timestep": episodes[index].get("end_step"),
            "reward": reward,
            "moving_average": statistics.fmean(history),
        })
    assessment = (
        "stagnating" if flat else
        "declining" if change is not None and change < -decline_threshold else
        "improving" if change is not None and change > decline_threshold else
        "stable" if len(rewards) >= decline_window else "insufficient_data"
    )
    return {
        "run_id": run_id,
        "available": bool(rewards),
        "assessment": assessment,
        "change_fraction": change,
        "volatility": statistics.pstdev(rewards[-20:]) if len(rewards) >= 2 else None,
        "episodes": len(episodes),
        "series": series,
        "lengths": lengths,
        "thresholds": {"flat_range": flat_threshold, "decline_fraction": decline_threshold},
    }


@router.get("/runs/{run_id}/decisions")
def run_decisions(
    run_id: RunIdPath,
    request: Request,
    episode: int | None = Query(default=None, ge=1),
    source: Literal["agent", "human"] | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    reader = TrajectoryReader(store_path())
    stored = reader.get_run(run_id)
    if stored is None:
        return {"run_id": run_id, "total": 0, "limit": limit, "offset": offset, "items": []}
    steps = reader.steps(run_id, episode=episode, source=source, offset=offset, limit=limit)
    return {
        "run_id": run_id, "total": stored.get("step_count", 0), "limit": limit, "offset": offset,
        "items": [
            {
                "step_index": step["step_index"], "episode": step["episode"],
                "episode_step": step["episode_step"], "timestamp": step["timestamp"],
                "observation": step["observation"], "action": step["action"],
                "reward": step["reward"], "next_observation": step["next_observation"],
                "terminated": step["terminated"], "truncated": step["truncated"],
                "source": step["source"], "chaos": step["chaos"],
            }
            for step in steps
        ],
    }

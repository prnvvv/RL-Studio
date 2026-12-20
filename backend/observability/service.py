"""Persistent observability records derived only from real RL Studio activity.

The service never invents metrics. It stores log records, resource samples,
threshold alerts and diagnostic reports in the existing SQLite database, and
reads run identity from the training-history catalog so one run's evidence
cannot be attributed to another.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from backend.database.connection import Database
from backend.database.utils import utc_now_iso

logger = logging.getLogger(__name__)

SEVERITIES = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")
COMPARATORS = ("below", "above", "drop_fraction", "flat_range")
DEFAULT_RULES: tuple[dict[str, Any], ...] = (
    {
        "name": "Success rate below floor",
        "metric": "success_rate",
        "comparator": "below",
        "threshold": 0.2,
        "severity": "WARNING",
        "window": 8,
        "cooldown_seconds": 600,
        "description": "Mean success rate over recent episodes fell below the configured floor.",
    },
    {
        "name": "Reward decline",
        "metric": "reward_drop_fraction",
        "comparator": "drop_fraction",
        "threshold": 0.35,
        "severity": "WARNING",
        "window": 6,
        "cooldown_seconds": 600,
        "description": "Recent mean episode reward dropped by more than the configured fraction.",
    },
    {
        "name": "Reward stagnation",
        "metric": "reward_flat_range",
        "comparator": "flat_range",
        "threshold": 0.05,
        "severity": "INFO",
        "window": 10,
        "cooldown_seconds": 900,
        "description": "Episode reward stayed within the configured absolute range.",
    },
    {
        "name": "Episode length increase",
        "metric": "episode_length",
        "comparator": "above",
        "threshold": 0.75,
        "severity": "WARNING",
        "window": 6,
        "cooldown_seconds": 600,
        "description": "Recent mean episode length increased by more than the configured fraction.",
    },
    {
        "name": "Policy loss increase",
        "metric": "loss_increase_fraction",
        "comparator": "above",
        "threshold": 1.0,
        "severity": "WARNING",
        "window": 5,
        "cooldown_seconds": 600,
        "description": "Recent mean policy loss increased by more than the configured fraction.",
    },
)

_SENSITIVE = ("password", "secret", "token", "api_key", "apikey", "authorization", "credential")
_service: ObservabilityService | None = None
_service_lock = threading.Lock()
_last_prune = 0.0


def configure(database: Database) -> None:
    """Bind the shared service to the application's database (called at startup)."""
    global _service
    with _service_lock:
        _service = ObservabilityService(database)


def default_service() -> ObservabilityService:
    """Service used by training threads; app startup calls ``configure`` first."""
    global _service
    if _service is None:
        from backend.database.config import DatabaseConfig

        with _service_lock:
            if _service is None:
                _service = ObservabilityService(Database(DatabaseConfig.from_env()))
    return _service


def correlation_id(run_id: str) -> str:
    return f"run:{run_id}"


def _loads(text: Any, default: Any) -> Any:
    try:
        return json.loads(text) if text else default
    except (TypeError, ValueError):
        return default


def _clean(value: Any, depth: int = 0) -> Any:
    """Redact secrets and bound structured metadata before persistence."""
    if depth > 4:
        return "[truncated]"
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, item in value.items():
            name = str(key).lower()
            if any(marker in name for marker in _SENSITIVE):
                out[str(key)] = "[redacted]"
            else:
                out[str(key)] = _clean(item, depth + 1)
        return out
    if isinstance(value, (list, tuple)):
        return [_clean(item, depth + 1) for item in value[:50]]
    if isinstance(value, str):
        return value[:2000]
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    return str(value)[:2000]


def _iso(value: str | None) -> str:
    return value or utc_now_iso()


def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


class ObservabilityService:
    def __init__(self, database: Database) -> None:
        self.database = database

    # ------------------------------------------------------------------ logs
    def _run_context(self, run_id: str, project_id: str | None, experiment_id: str | None) -> tuple[str | None, str | None]:
        if project_id is not None and experiment_id is not None:
            return project_id, experiment_id
        with self.database.read() as conn:
            row = conn.execute(
                "SELECT project_id, experiment_id FROM training_runs WHERE run_id = ?", (run_id,)
            ).fetchone()
        if row is None:
            return project_id, experiment_id
        return project_id if project_id is not None else row["project_id"], (
            experiment_id if experiment_id is not None else row["experiment_id"]
        )

    def record_log(
        self,
        *,
        run_id: str,
        level: str,
        component: str,
        message: str,
        details: dict[str, Any] | None = None,
        event_type: str = "log",
        timestamp: str | None = None,
        project_id: str | None = None,
        experiment_id: str | None = None,
        stack_trace: str | None = None,
    ) -> str:
        level = level.upper() if level.upper() in SEVERITIES else "INFO"
        project_id, experiment_id = self._run_context(run_id, project_id, experiment_id)
        log_id = f"log_{uuid.uuid4().hex[:16]}"
        now = _iso(timestamp)
        with self.database.write() as conn:
            conn.execute(
                """INSERT INTO observability_logs
                (log_id, project_id, run_id, experiment_id, timestamp, severity, component, event_type,
                 message, details_json, stack_trace, correlation_id, created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    log_id, project_id, run_id, experiment_id, now, level, component[:64], event_type[:64],
                    message[:2000], json.dumps(_clean(details or {}), sort_keys=True, default=str),
                    stack_trace[:8000] if stack_trace else None, correlation_id(run_id), utc_now_iso(),
                ),
            )
        self._maybe_prune()
        return log_id

    def list_logs(
        self,
        *,
        project_id: str | None,
        severity: str | None = None,
        run_id: str | None = None,
        experiment_id: str | None = None,
        component: str | None = None,
        event_type: str | None = None,
        q: str | None = None,
        from_timestamp: str | None = None,
        to_timestamp: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        where = ["project_id IS ?"]
        params: list[Any] = [project_id]
        for column, value in (
            ("severity", severity), ("run_id", run_id), ("experiment_id", experiment_id),
            ("component", component), ("event_type", event_type),
        ):
            if value:
                where.append(f"{column} = ?")
                params.append(value)
        if q:
            where.append("(message LIKE ? OR event_type LIKE ? OR component LIKE ?)")
            pattern = f"%{q}%"
            params.extend([pattern, pattern, pattern])
        if from_timestamp:
            where.append("timestamp >= ?")
            params.append(from_timestamp)
        if to_timestamp:
            where.append("timestamp <= ?")
            params.append(to_timestamp)
        clause = " AND ".join(where)
        with self.database.read() as conn:
            total = conn.execute(
                f"SELECT COUNT(*) FROM observability_logs WHERE {clause}", params
            ).fetchone()[0]
            rows = conn.execute(
                f"""SELECT * FROM observability_logs WHERE {clause}
                    ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?""",
                (*params, limit, offset),
            ).fetchall()
        return {"total": total, "limit": limit, "offset": offset, "items": [self._log_view(r) for r in rows]}

    @staticmethod
    def _log_view(row: Any) -> dict[str, Any]:
        return {
            "log_id": row["log_id"], "project_id": row["project_id"], "run_id": row["run_id"],
            "experiment_id": row["experiment_id"], "timestamp": row["timestamp"],
            "severity": row["severity"], "component": row["component"], "event_type": row["event_type"],
            "message": row["message"], "details": _loads(row["details_json"], {}),
            "stack_trace": row["stack_trace"], "correlation_id": row["correlation_id"],
        }

    def get_log(self, log_id: str, project_id: str | None) -> dict[str, Any] | None:
        with self.database.read() as conn:
            row = conn.execute(
                "SELECT * FROM observability_logs WHERE log_id = ? AND project_id IS ?", (log_id, project_id)
            ).fetchone()
        return None if row is None else self._log_view(row)

    # -------------------------------------------------------------- resources
    def record_resource(self, run_id: str, snapshot: Any, *, project_id: str | None = None) -> str:
        project_id, _ = self._run_context(run_id, project_id, None)
        sample_id = f"res_{uuid.uuid4().hex[:16]}"
        with self.database.write() as conn:
            conn.execute(
                """INSERT INTO resource_samples
                (sample_id, project_id, run_id, timestamp, cpu_percent, memory_percent,
                 memory_used_bytes, memory_total_bytes, gpu_available, gpu_count,
                 gpu_utilization_percent, gpu_memory_percent, source, metadata_json)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    sample_id, project_id, run_id, utc_now_iso(), snapshot.cpu_percent,
                    snapshot.memory_percent, snapshot.memory_used_bytes, snapshot.memory_total_bytes,
                    int(snapshot.gpu_available), snapshot.gpu_count, snapshot.gpu_utilization_percent,
                    snapshot.gpu_memory_percent, snapshot.source,
                    json.dumps(snapshot.metadata, sort_keys=True),
                ),
            )
        self._maybe_prune()
        return sample_id

    def list_resources(
        self, run_id: str, project_id: str | None, limit: int = 200, offset: int = 0
    ) -> dict[str, Any]:
        with self.database.read() as conn:
            total = conn.execute(
                "SELECT COUNT(*) FROM resource_samples WHERE run_id = ? AND project_id IS ?",
                (run_id, project_id),
            ).fetchone()[0]
            rows = conn.execute(
                """SELECT * FROM resource_samples WHERE run_id = ? AND project_id IS ?
                   ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?""",
                (run_id, project_id, limit, offset),
            ).fetchall()
        return {"total": total, "limit": limit, "offset": offset, "items": [self._resource_view(r) for r in rows]}

    @staticmethod
    def _resource_view(row: Any) -> dict[str, Any]:
        available = bool(row["gpu_available"])
        return {
            "sample_id": row["sample_id"], "run_id": row["run_id"], "timestamp": row["timestamp"],
            "cpu": {"percent": row["cpu_percent"], "unit": "percent", "basis": "process"},
            "memory": {
                "percent": row["memory_percent"], "unit": "percent",
                "used_bytes": row["memory_used_bytes"], "total_bytes": row["memory_total_bytes"],
                "basis": "process working set / system total",
            },
            "gpu": {
                "available": available, "count": row["gpu_count"] if available else 0,
                "utilization_percent": row["gpu_utilization_percent"] if available else None,
                "memory_percent": row["gpu_memory_percent"] if available else None,
                "unit": "percent",
            },
            "source": row["source"], "metadata": _loads(row["metadata_json"], {}),
        }

    # ------------------------------------------------------------------- rules
    def list_rules(self, project_id: str | None) -> list[dict[str, Any]]:
        with self.database.read() as conn:
            rows = conn.execute(
                "SELECT * FROM alert_rules WHERE project_id IS ? ORDER BY metric, rule_id", (project_id,)
            ).fetchall()
        overrides = {row["metric"]: self._rule_view(row) for row in rows}
        result: list[dict[str, Any]] = []
        for default in DEFAULT_RULES:
            rule = overrides.get(default["metric"], {**default, "rule_id": f"default:{default['metric']}", "enabled": True})
            result.append({**rule, "default": default["metric"] not in overrides})
        return result

    @staticmethod
    def _rule_view(row: Any, *, is_default: bool = False) -> dict[str, Any]:
        return {
            "rule_id": row["rule_id"], "project_id": row["project_id"], "name": row["name"],
            "metric": row["metric"], "comparator": row["comparator"], "threshold": row["threshold"],
            "severity": row["severity"], "window": row["window"],
            "cooldown_seconds": row["cooldown_seconds"], "enabled": bool(row["enabled"]),
            "description": row["description"], "default": is_default,
        }

    def save_rule(self, project_id: str | None, payload: dict[str, Any]) -> dict[str, Any]:
        rule_id = payload.get("rule_id") or f"rule_{uuid.uuid4().hex[:12]}"
        now = utc_now_iso()
        with self.database.write() as conn:
            existing = conn.execute(
                "SELECT created_at FROM alert_rules WHERE rule_id = ? AND project_id IS ?", (rule_id, project_id)
            ).fetchone()
            created_at = existing["created_at"] if existing else now
            conn.execute(
                """INSERT INTO alert_rules
                (rule_id, project_id, name, metric, comparator, threshold, severity, window,
                 cooldown_seconds, enabled, description, created_at, updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(rule_id) DO UPDATE SET
                 name=excluded.name, metric=excluded.metric, comparator=excluded.comparator,
                 threshold=excluded.threshold, severity=excluded.severity, window=excluded.window,
                 cooldown_seconds=excluded.cooldown_seconds, enabled=excluded.enabled,
                 description=excluded.description, updated_at=excluded.updated_at""",
                (
                    rule_id, project_id, payload["name"], payload["metric"], payload["comparator"],
                    float(payload["threshold"]), payload["severity"], int(payload["window"]),
                    int(payload["cooldown_seconds"]), int(bool(payload.get("enabled", True))),
                    payload.get("description", ""), created_at, now,
                ),
            )
        return {**payload, "rule_id": rule_id, "project_id": project_id, "created_at": created_at, "default": False}

    def delete_rule(self, project_id: str | None, rule_id: str) -> bool:
        with self.database.write() as conn:
            cursor = conn.execute(
                "DELETE FROM alert_rules WHERE rule_id = ? AND project_id IS ?", (rule_id, project_id)
            )
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ alerts
    def create_alert(
        self,
        *,
        run_id: str,
        rule: dict[str, Any],
        value: float,
        message: str,
        evidence: dict[str, Any],
        timestamp: str | None = None,
    ) -> dict[str, Any] | None:
        project_id, experiment_id = self._run_context(run_id, None, None)
        now = _iso(timestamp)
        cooldown = max(1, int(rule.get("cooldown_seconds", 300)))
        bucket = int(datetime.fromisoformat(now.replace("Z", "+00:00")).timestamp()) // cooldown
        dedupe = f"{rule['rule_id']}:{run_id}:{bucket}"
        alert_id = f"alt_{uuid.uuid4().hex[:16]}"
        with self.database.write() as conn:
            existing = conn.execute("SELECT alert_id FROM alerts WHERE dedupe_key = ?", (dedupe,)).fetchone()
            if existing is not None:
                conn.execute(
                    """UPDATE alerts SET value = ?, message = ?, evidence_json = ?, timestamp = ?,
                       occurrences = occurrences + 1 WHERE dedupe_key = ?""",
                    (value, message, json.dumps(_clean(evidence), sort_keys=True, default=str), now, dedupe),
                )
                alert_id = existing["alert_id"]
                created = False
            else:
                conn.execute(
                    """INSERT INTO alerts
                    (alert_id, project_id, run_id, experiment_id, rule_id, metric, severity, value,
                     threshold, message, evidence_json, timestamp, correlation_id, dedupe_key, created_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        alert_id, project_id, run_id, experiment_id, rule["rule_id"], rule["metric"],
                        rule["severity"], value, rule["threshold"], message,
                        json.dumps(_clean(evidence), sort_keys=True, default=str), now,
                        correlation_id(run_id), dedupe, utc_now_iso(),
                    ),
                )
                created = True
        if created and rule["severity"] in ("ERROR", "CRITICAL"):
            self.create_diagnostic(
                run_id=run_id,
                severity=rule["severity"],
                status="open",
                summary=message,
                evidence=[{"type": "alert", "id": alert_id, "metric": rule["metric"], "value": value}],
                causes=[f"Possible: {rule.get('description', 'the configured alert condition was met')}"],
                impact="Training quality or stability may be degraded; inspect the linked metrics before acting.",
                metadata={"rule_id": rule["rule_id"], "alert_id": alert_id},
                timestamp=now,
            )
        self._maybe_prune()
        return {
            "alert_id": alert_id, "run_id": run_id, "rule_id": rule["rule_id"],
            "metric": rule["metric"], "severity": rule["severity"], "value": value,
            "threshold": rule["threshold"], "message": message, "timestamp": now,
            "correlation_id": correlation_id(run_id), "created": created,
        }

    def list_alerts(
        self, run_id: str, project_id: str | None, severity: str | None = None,
        limit: int = 100, offset: int = 0,
    ) -> dict[str, Any]:
        where = "run_id = ? AND project_id IS ?"
        params: list[Any] = [run_id, project_id]
        if severity:
            where += " AND severity = ?"
            params.append(severity)
        with self.database.read() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM alerts WHERE {where}", params).fetchone()[0]
            rows = conn.execute(
                f"SELECT * FROM alerts WHERE {where} ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
        return {"total": total, "limit": limit, "offset": offset, "items": [self._alert_view(r) for r in rows]}

    def project_alerts(
        self, project_id: str | None, severity: str | None = None, limit: int = 100, offset: int = 0
    ) -> dict[str, Any]:
        where = "project_id IS ?"
        params: list[Any] = [project_id]
        if severity:
            where += " AND severity = ?"
            params.append(severity)
        with self.database.read() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM alerts WHERE {where}", params).fetchone()[0]
            rows = conn.execute(
                f"SELECT * FROM alerts WHERE {where} ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
        return {"total": total, "limit": limit, "offset": offset, "items": [self._alert_view(r) for r in rows]}

    @staticmethod
    def _alert_view(row: Any) -> dict[str, Any]:
        return {
            "alert_id": row["alert_id"], "run_id": row["run_id"], "rule_id": row["rule_id"],
            "metric": row["metric"], "severity": row["severity"], "value": row["value"],
            "threshold": row["threshold"], "message": row["message"],
            "evidence": _loads(row["evidence_json"], {}), "timestamp": row["timestamp"],
            "correlation_id": row["correlation_id"], "occurrences": row["occurrences"],
        }

    # -------------------------------------------------------------- diagnostics
    def create_diagnostic(
        self,
        *,
        run_id: str,
        severity: str,
        status: str,
        summary: str,
        evidence: list[dict[str, Any]],
        causes: list[str],
        impact: str,
        metadata: dict[str, Any] | None = None,
        timestamp: str | None = None,
        correlation_key: str | None = None,
    ) -> str:
        project_id, experiment_id = self._run_context(run_id, None, None)
        now = _iso(timestamp)
        key = correlation_key or f"{run_id}:{summary[:80]}"
        report_id = "diag_" + uuid5(NAMESPACE_URL, f"rl-studio:diagnostic:{key}").hex[:16]
        with self.database.write() as conn:
            conn.execute(
                """INSERT INTO diagnostic_reports
                (report_id, project_id, run_id, experiment_id, timestamp, severity, status, summary,
                 evidence_json, causes_json, impact, correlation_id, metadata_json, created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(report_id) DO UPDATE SET
                 severity=excluded.severity, status=excluded.status, summary=excluded.summary,
                 evidence_json=excluded.evidence_json, causes_json=excluded.causes_json,
                 impact=excluded.impact, timestamp=excluded.timestamp""",
                (
                    report_id, project_id, run_id, experiment_id, now, severity, status, summary[:1000],
                    json.dumps(_clean(evidence), sort_keys=True, default=str),
                    json.dumps([str(c) for c in causes[:8]], sort_keys=True), impact[:1000],
                    correlation_id(run_id),
                    json.dumps({**(metadata or {}), "correlation_key": key}, sort_keys=True, default=str),
                    utc_now_iso(),
                ),
            )
        self._maybe_prune()
        return report_id

    def record_failure(self, *, run_id: str, error: str, exception_type: str | None, timestamp: str | None) -> str:
        return self.create_diagnostic(
            run_id=run_id,
            severity="CRITICAL",
            status="confirmed_failure",
            summary=f"Training run failed: {error[:300]}",
            evidence=[{"type": "run_status", "status": "failed"}, {"type": "error", "message": error[:500]}],
            causes=["Confirmed: the training thread reported a failure; see the linked error log for its category."],
            impact="No further training progress is expected for this run.",
            metadata={"exception_type": exception_type},
            timestamp=timestamp,
            correlation_key=f"{run_id}:failure",
        )

    def list_diagnostics(
        self, run_id: str, project_id: str | None, severity: str | None = None,
        limit: int = 100, offset: int = 0,
    ) -> dict[str, Any]:
        where = "run_id = ? AND project_id IS ?"
        params: list[Any] = [run_id, project_id]
        if severity:
            where += " AND severity = ?"
            params.append(severity)
        with self.database.read() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM diagnostic_reports WHERE {where}", params).fetchone()[0]
            rows = conn.execute(
                f"SELECT * FROM diagnostic_reports WHERE {where} ORDER BY timestamp DESC, rowid DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
        return {"total": total, "limit": limit, "offset": offset, "items": [self._diagnostic_view(r) for r in rows]}

    @staticmethod
    def _diagnostic_view(row: Any) -> dict[str, Any]:
        return {
            "report_id": row["report_id"], "run_id": row["run_id"], "timestamp": row["timestamp"],
            "severity": row["severity"], "status": row["status"], "summary": row["summary"],
            "evidence": _loads(row["evidence_json"], []), "causes": _loads(row["causes_json"], []),
            "impact": row["impact"], "correlation_id": row["correlation_id"],
            "metadata": _loads(row["metadata_json"], {}),
        }

    # ------------------------------------------------------------ trend alerts
    def evaluate_episode(
        self,
        run_id: str,
        *,
        episode: int,
        reward: float,
        length: int,
        success_rate: float,
        rewards: list[float],
        lengths: list[int],
    ) -> list[dict[str, Any]]:
        fired: list[dict[str, Any]] = []
        project_id, _ = self._run_context(run_id, None, None)
        for rule in self.list_rules(project_id):
            if not rule["enabled"]:
                continue
            window = max(2, min(50, int(rule["window"])))
            metric = rule["metric"]
            value: float | None = None
            message: str | None = None
            evidence: dict[str, Any] = {"episode": episode, "window": window}
            if metric == "success_rate" and len(rewards) >= window:
                value = float(success_rate)
                if value < float(rule["threshold"]):
                    message = f"Success rate {value:.0%} is below the configured floor of {float(rule['threshold']):.0%}."
                    evidence["success_rate"] = value
            elif metric == "reward_drop_fraction" and len(rewards) >= window * 2:
                previous = _mean(rewards[-window * 2:-window])
                recent = _mean(rewards[-window:])
                value = (previous - recent) / abs(previous) if previous else 0.0
                if value > float(rule["threshold"]):
                    message = (
                        f"Mean reward fell from {previous:.2f} to {recent:.2f} "
                        f"({value:.0%} drop over {window} episodes)."
                    )
                    evidence.update({"previous_mean": previous, "recent_mean": recent})
            elif metric == "reward_flat_range" and len(rewards) >= window:
                sample = rewards[-window:]
                value = max(sample) - min(sample)
                if value <= float(rule["threshold"]):
                    message = (
                        f"Reward stayed within {value:.3f} over {window} episodes "
                        f"(configured maximum range {float(rule['threshold']):.3f})."
                    )
                    evidence.update({"minimum": min(sample), "maximum": max(sample)})
            elif metric == "episode_length" and len(lengths) >= window * 2:
                previous = _mean([float(v) for v in lengths[-window * 2:-window]])
                recent = _mean([float(v) for v in lengths[-window:]])
                value = (recent - previous) / previous if previous else 0.0
                if value > float(rule["threshold"]):
                    message = (
                        f"Mean episode length rose from {previous:.1f} to {recent:.1f} steps "
                        f"({value:.0%} increase over {window} episodes)."
                    )
                    evidence.update({"previous_mean": previous, "recent_mean": recent})
            if message is not None and value is not None:
                alert = self.create_alert(
                    run_id=run_id, rule=rule, value=float(value), message=message, evidence=evidence
                )
                if alert is not None:
                    fired.append(alert)
        return fired

    def evaluate_update(self, run_id: str, *, losses: list[float], timestep: int) -> list[dict[str, Any]]:
        fired: list[dict[str, Any]] = []
        project_id, _ = self._run_context(run_id, None, None)
        for rule in self.list_rules(project_id):
            if rule["metric"] != "loss_increase_fraction" or not rule["enabled"]:
                continue
            window = max(2, min(20, int(rule["window"])))
            if len(losses) < window * 2:
                continue
            previous = _mean(losses[-window * 2:-window])
            recent = _mean(losses[-window:])
            value = (recent - previous) / abs(previous) if previous else 0.0
            if value > float(rule["threshold"]):
                alert = self.create_alert(
                    run_id=run_id, rule=rule, value=float(value),
                    message=(
                        f"Mean policy loss rose from {previous:.4f} to {recent:.4f} "
                        f"({value:.0%} increase over {window} updates)."
                    ),
                    evidence={"timestep": timestep, "previous_mean": previous, "recent_mean": recent},
                )
                if alert is not None:
                    fired.append(alert)
        return fired

    # ------------------------------------------------------------------ health
    def assess_health(self, run_id: str, project_id: str | None) -> dict[str, Any]:
        with self.database.read() as conn:
            run = conn.execute(
                """SELECT status, final_metrics_json, total_timesteps, total_episodes, error, updated_at
                   FROM training_runs WHERE run_id = ? AND project_id IS ?""",
                (run_id, project_id),
            ).fetchone()
            alert_rows = conn.execute(
                "SELECT severity, metric, COUNT(*) AS count FROM alerts WHERE run_id = ? GROUP BY severity, metric",
                (run_id,),
            ).fetchall()
            log_rows = conn.execute(
                """SELECT component, COUNT(*) AS count FROM observability_logs
                   WHERE run_id = ? AND severity IN ('ERROR','CRITICAL') GROUP BY component""",
                (run_id,),
            ).fetchall()
            resource = conn.execute(
                "SELECT * FROM resource_samples WHERE run_id = ? ORDER BY timestamp DESC LIMIT 1", (run_id,)
            ).fetchone()
        checks: list[dict[str, str]] = []
        score = 100
        if run is None:
            return {
                "run_id": run_id, "status": "unavailable", "score": None,
                "as_of": utc_now_iso(), "checks": [
                    {"name": "run_record", "status": "unavailable", "detail": "No run record is available in this project."}
                ],
            }
        status = str(run["status"])
        metrics = _loads(run["final_metrics_json"], {})
        checks.append({
            "name": "run_lifecycle",
            "status": "critical" if status == "failed" else ("ok" if status in ("completed", "stopped") else "info"),
            "detail": f"Recorded run status is {status}.",
        })
        if status == "failed":
            score -= 45
        alerts = {row["metric"]: row for row in alert_rows}
        for severity, penalty in (("CRITICAL", 35), ("ERROR", 20), ("WARNING", 6)):
            count = sum(int(row["count"]) for row in alert_rows if row["severity"] == severity)
            if count:
                score -= min(40, count * penalty)
        reward_alerts = [row for row in alert_rows if str(row["metric"]).startswith("reward")]
        checks.append({
            "name": "reward_trend",
            "status": "warning" if reward_alerts else "ok",
            "detail": (
                f"{sum(int(row['count']) for row in reward_alerts)} recorded reward trend alert(s)."
                if reward_alerts else "No reward trend alert has been triggered for this run."
            ),
        })
        success = metrics.get("success_rate")
        checks.append({
            "name": "agent_behaviour",
            "status": "warning" if isinstance(success, (int, float)) and success < 0.2 else "ok",
            "detail": (
                f"Recorded success rate is {float(success):.0%}."
                if isinstance(success, (int, float)) else "No success rate has been recorded for this run."
            ),
        })
        error_logs = sum(int(row["count"]) for row in log_rows)
        checks.append({
            "name": "environment_and_resources",
            "status": "warning" if error_logs else "ok",
            "detail": f"{error_logs} recorded error/critical log(s) for this run.",
        })
        checks.append({
            "name": "resource_sampling",
            "status": "ok" if resource is not None else "unavailable",
            "detail": (
                "Latest process sample recorded."
                if resource is not None else "No resource sample has been recorded for this run."
            ),
        })
        score = max(0, min(100, score))
        overall = "critical" if score < 45 else ("degraded" if score < 70 else ("warning" if score < 90 else "healthy"))
        if alerts.get("success_rate") is not None and status in ("running", "paused"):
            overall = "degraded" if overall == "healthy" else overall
        return {
            "run_id": run_id, "status": overall, "score": score,
            "as_of": run["updated_at"] or utc_now_iso(), "checks": checks,
            "alerts": [{"metric": row["metric"], "severity": row["severity"], "count": row["count"]} for row in alert_rows],
        }

    # -------------------------------------------------------------- config diff
    @staticmethod
    def compare_configuration(expected: dict[str, Any], actual: dict[str, Any]) -> list[dict[str, Any]]:
        differences: list[dict[str, Any]] = []

        def walk(path: str, left: Any, right: Any) -> None:
            if isinstance(left, dict) and isinstance(right, dict):
                for key in sorted(set(left) | set(right)):
                    child = f"{path}.{key}" if path else str(key)
                    walk(child, left.get(key), right.get(key))
                return
            if left != right:
                differences.append({"path": path or "configuration", "expected": left, "actual": right})

        walk("", expected, actual)
        return differences

    # ---------------------------------------------------------------- retention
    def _maybe_prune(self, force: bool = False) -> None:
        global _last_prune
        import time

        now = time.monotonic()
        if not force and now - _last_prune < 3600:
            return
        _last_prune = now
        days = max(1, int(os.getenv("RL_STUDIO_OBSERVABILITY_RETENTION_DAYS", "30")))
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        try:
            with self.database.write() as conn:
                for table in ("observability_logs", "resource_samples", "alerts", "diagnostic_reports"):
                    conn.execute(f"DELETE FROM {table} WHERE timestamp < ?", (cutoff,))
        except Exception:
            logger.warning("Observability retention cleanup failed", exc_info=True)

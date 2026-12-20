from __future__ import annotations

import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.database.config import DatabaseConfig
from backend.provenance.models import (
    ArtifactRegistration,
    IncidentRegistration,
    RunRegistration,
)
from backend.studio.manager import SessionManager
from backend.studio.session import Status, TrainingSession


def test_e2e_smoke_project_session_verify_report(monkeypatch) -> None:
    """Lightweight API smoke: create project -> create/start Studio session -> poll metrics/events -> run verification -> load report/evaluation."""

    # Use an isolated manager: the fake_start below leaves a RUNNING session that would otherwise
    # block every later test through the single-trainer guard on the global singleton.
    monkeypatch.setattr("backend.api.routers.studio.manager", SessionManager())

    def fake_start(self: TrainingSession) -> dict[str, object]:
        with self._lock:
            if self.status == Status.INITIALIZED:
                self.run_index = 1
                self._status = Status.RUNNING
                self._timestep = 128
                self._episode_count = 4
                self.hub.publish("lifecycle", {"status": "running", "previous": "initialized", "run_id": self.run_id})
                self.hub.publish("progress", {"run_id": self.run_id, "timestep": 128, "episodes": 4, "mean_reward": 12.5})
        return self.snapshot()

    monkeypatch.setattr(TrainingSession, "start", fake_start)

    with tempfile.TemporaryDirectory() as td:
        config = DatabaseConfig.for_tests(Path(td))
        with TestClient(create_app(config)) as client:
            services = client.app.state.services

            # 1) Create project
            project = client.post("/api/v1/projects", json={"name": "Smoke Project"})
            assert project.status_code == 201
            project_id = project.json()["project_id"]
            assert project_id.startswith("prj_")

            # 2) Create + start Studio session (unscoped smoke; project creation above is the project flow)
            session = client.post(
                "/api/v1/studio/sessions",
                json={
                    "name": "Smoke Session",
                    "environment": "warehouse",
                    "agent": "PPO",
                    "training": {"total_timesteps": 1000},
                },
            )
            assert session.status_code == 201
            session_id = session.json()["session_id"]

            started = client.post(f"/api/v1/studio/sessions/{session_id}/start")
            assert started.status_code == 200
            body = started.json()
            run_id = body["run_id"]
            assert run_id
            assert body["status"] == "running"

            # 3) Poll metrics/events
            snap = client.get(f"/api/v1/studio/sessions/{session_id}")
            assert snap.status_code == 200
            snap_body = snap.json()
            assert snap_body["status"] == "running"
            assert "progress" in snap_body
            assert snap_body["progress"]["timestep"] == 128

            events = client.get(f"/api/v1/studio/sessions/{session_id}/events?after=0")
            assert events.status_code == 200
            events_body = events.json()
            assert isinstance(events_body.get("events"), list)
            assert len(events_body["events"]) >= 1

            # 4) Run verification (seed minimal provenance for the started run)
            services.provenance.register_run(
                RunRegistration(
                    run_id=run_id,
                    environment_id="warehouse",
                    environment_version="warehouse_v1",
                    agent_config_fingerprint="ppo-smoke",
                )
            )
            artifact_path = config.artifact_root / run_id / "checkpoint_10.zip"
            artifact_path.parent.mkdir(parents=True, exist_ok=True)
            artifact_path.write_bytes(b"checkpoint")
            services.provenance.register_artifact(
                ArtifactRegistration(
                    artifact_id="artifact_smoke",
                    run_id=run_id,
                    artifact_type="checkpoint",
                    artifact_path=f"{run_id}/checkpoint_10.zip",
                    checkpoint_id="checkpoint_10",
                    timestep=10,
                    included_state_components=["policy", "optimizer", "rng", "counters"],
                    metadata={"serialization_format": "zip", "observation_space": [4], "action_space": [4]},
                )
            )
            services.provenance.register_incident(
                IncidentRegistration(
                    incident_id="incident_smoke",
                    run_id=run_id,
                    verification_id="verification_smoke",
                    environment_id="warehouse",
                    environment_version="warehouse_v1",
                    source_environment_version="warehouse_v1",
                )
            )

            episodes = [
                {"episode_id": f"ep_{i}", "seed": i, "reward": 90.0, "episode_length": 50, "success": True}
                for i in range(1, 5)
            ]
            verify = client.post(
                "/api/v1/verification/verify",
                json={
                    "agent_metadata": {"agent_id": "smoke-agent", "agent_type": "ppo"},
                    "environment_config": {"environment_id": "warehouse", "environment_version": "warehouse_v1"},
                    "training_config": {"total_timesteps": 1000},
                    "execution_evidence": {"episodes": episodes, "run_id": run_id},
                },
            )
            assert verify.status_code == 200
            verify_body = verify.json()
            assert "overall_status" in verify_body or "status" in verify_body

            # 5) Load report/evaluation
            evaluation = client.post(
                "/api/v1/incidents/incident_smoke/evaluations",
                json={
                    "baseline_run_id": run_id,
                    "baseline_checkpoint_id": "checkpoint_10",
                    "recovered_run_id": run_id,
                    "recovered_checkpoint_id": "checkpoint_10",
                    "evaluation_environment_version": "warehouse_v1",
                    "environment_healthy": True,
                    "baseline_episodes": episodes,
                    "recovered_episodes": episodes,
                    "acceptance_criteria": {
                        "minimum_recovered_success_rate": 0.8,
                        "maximum_success_rate_regression_vs_healthy": 0.0,
                        "minimum_valid_episodes_per_group": 4,
                        "require_no_episode_errors": True,
                    },
                },
            )
            assert evaluation.status_code == 201
            evaluation_body = evaluation.json()
            evaluation_id = evaluation_body["evaluation_id"]
            assert evaluation_id

            loaded = client.get(f"/api/v1/incidents/incident_smoke/evaluations/{evaluation_id}")
            assert loaded.status_code == 200
            assert loaded.json()["evaluation_id"] == evaluation_id

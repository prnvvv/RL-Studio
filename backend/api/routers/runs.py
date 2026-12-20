"""Legacy run-control stubs.

DEPRECATED: kept only for existing frontend polling clients (`/api/v1/runs/*`).
Studio/training-history endpoints are the real run lifecycle source.
Do not add new callers; remove after legacy clients migrate.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from backend.workers.training_worker import worker

router = APIRouter(prefix="/api/v1", tags=["runs-legacy"], deprecated=True)


@router.post("/runs/start")
async def start_run(config: dict[str, Any]) -> dict[str, Any]:
    run_id = config.get("run_id") or "run_default"
    def _do():
        return {"run_id": run_id, "started": True}
    worker.submit(run_id, _do)
    return {"run_id": run_id, "status": "queued"}


@router.post("/runs/{run_id}/stop")
async def stop_run(run_id: str) -> dict[str, Any]:
    return {"run_id": run_id, "status": "stop_requested", "idempotent": True}


@router.get("/runs/{run_id}/status")
async def get_run_status(run_id: str) -> dict[str, Any]:
    return worker.status(run_id)
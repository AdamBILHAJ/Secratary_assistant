"""Admin-only overview and maintenance endpoints."""

from __future__ import annotations

import logging
import os
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends

from database import ping_database
from services.auth_service import count_pending_users, require_admin
from services.schedule_store import refresh_snapshot_from_mongo, snapshot_file_status

logger = logging.getLogger(__name__)

SERVICE_NAME = "SHIFT — Smart Hub for ISET Facilities & Timetables"
SERVICE_VERSION = "0.6.0"

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_admin)],
)


async def _build_overview(*, refresh: bool = False) -> dict[str, Any]:
    mongodb = await ping_database()
    snapshot = snapshot_file_status()
    refresh_note = None

    if refresh and mongodb["status"] == "connected":
        try:
            await refresh_snapshot_from_mongo()
            # The refresh helper returns the raw snapshot document. The admin
            # contract needs the status-shaped cache description instead.
            snapshot = snapshot_file_status()
            refresh_note = "Schedule snapshot refreshed from MongoDB."
        except Exception as exc:  # keep the overview useful on refresh failure
            logger.warning("Admin snapshot refresh failed: %s", exc)
            snapshot = snapshot_file_status()
            refresh_note = f"Snapshot refresh failed: {exc}"
    elif refresh:
        refresh_note = "Snapshot refresh skipped because MongoDB is unavailable."

    return {
        "service": {
            "name": SERVICE_NAME,
            "version": SERVICE_VERSION,
            "status": "ok" if mongodb["status"] == "connected" else "degraded",
        },
        "mongodb": mongodb,
        "snapshot": snapshot,
        "gemini": {
            "configured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
            "model": os.getenv("GEMINI_MODEL", "").strip() or None,
        },
        "pending_signups": await count_pending_users(),
        "refreshed_at": datetime.now(UTC).isoformat(),
        "refresh_note": refresh_note,
    }


@router.get("/overview", summary="Return admin workspace status")
async def admin_overview() -> dict[str, Any]:
    """Return service, database, snapshot, and Gemini status for admins."""
    return await _build_overview()


@router.post("/refresh", summary="Refresh the schedule snapshot")
async def admin_refresh() -> dict[str, Any]:
    """Rebuild the local JSON snapshot from MongoDB and return fresh status."""
    return await _build_overview(refresh=True)

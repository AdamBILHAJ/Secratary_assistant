"""Schedule parsing and MongoDB synchronisation endpoints."""

from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from routes.auth import get_current_user
from services.classroom_availability import DEFAULT_WEEK_START, calculate_active_week
from services.schedule_query import (
    execute_schedule_query,
    load_known_rooms,
    route_schedule_query,
)
from services.schedule_store import (
    ScheduleStoreError,
    count_schedules,
    distinct_classes,
    distinct_rooms,
    flatten_entries,
    get_week_start,
    latest_sync_metadata,
    read_snapshot,
    refresh_snapshot_from_mongo,
    snapshot_file_status,
    upsert_schedules,
)
from services.timetable_parser import TimetableParseError, parse_timetable_pdf
from services.timetable_upload import (
    TimetableUploadError,
    remove_temporary_pdf,
    validate_pdf_upload,
    write_temporary_pdf,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["schedules"], dependencies=[Depends(get_current_user)])


class ScheduleAskRequest(BaseModel):
    prompt: str = Field(
        ...,
        min_length=3,
        description="Natural-language room availability or schedule question.",
        examples=["Is room C9 free on Monday at 10h15-11h45?"],
    )


class ScheduleAskResponse(BaseModel):
    action: Literal[
        "check_room_availability", "find_available_rooms", "query_schedule"
    ]
    prompt: str
    filters: dict[str, Any]
    answer: str
    available: bool | None = None
    conflicts: list[dict[str, Any]] = Field(default_factory=list)
    available_rooms: list[str] = Field(default_factory=list)
    matching_sessions: list[dict[str, Any]] = Field(default_factory=list)
    relaxed: bool = False
    relaxed_fields: list[str] = Field(default_factory=list)
    relaxed_reason: str | None = None
    source: str
    model: str
    routing_error: str | None = None
    routing_note: str | None = None


class SyncCounts(BaseModel):
    classes: int
    rooms: int
    sessions: int


class SnapshotStatus(BaseModel):
    status: Literal["ready", "missing", "invalid", "stale"]
    path: str
    exists: bool
    synced_at: str | None = None
    sync_version: int | None = None
    generated_at: str | None = None
    source_file: str | None = None
    counts: SyncCounts


class TimetableSyncStatusResponse(BaseModel):
    status: Literal["ready", "empty"]
    week_start: str
    active_week: Literal["Q1", "Q2"]
    last_synced_at: str | None = None
    source_file: str | None = None
    counts: SyncCounts
    ready: bool
    snapshot: SnapshotStatus
    warnings: list[str] = Field(default_factory=list)


def _active_week(week_start: str | None) -> str:
    """Resolve the alternating week badge, falling back to the anchor date."""
    try:
        return calculate_active_week(date.today(), week_start or DEFAULT_WEEK_START)
    except ValueError:
        return calculate_active_week(date.today(), DEFAULT_WEEK_START)


@router.post(
    "/ask",
    response_model=ScheduleAskResponse,
    summary="Answer a natural-language room or schedule question",
)
async def ask_schedule(payload: ScheduleAskRequest) -> ScheduleAskResponse:
    """Route one prompt through Gemini and answer it from MongoDB schedules."""
    known_rooms = await load_known_rooms()
    routed = await route_schedule_query(payload.prompt, known_rooms=known_rooms)

    week_start = DEFAULT_WEEK_START
    try:
        stored_week_start = await get_week_start()
        if stored_week_start:
            week_start = stored_week_start
    except ScheduleStoreError:
        pass

    try:
        result = await execute_schedule_query(
            routed["decision"],
            payload.prompt,
            known_rooms=known_rooms,
            week_start=week_start,
            vocabulary=routed.get("vocabulary") or {},
        )
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not query MongoDB schedules: {exc}",
        ) from exc

    return ScheduleAskResponse.model_validate(
        {
            **result,
            "source": routed["source"],
            "model": routed["model"],
            "routing_error": routed.get("error"),
            "routing_note": routed.get("note"),
        }
    )


@router.post("/sync", summary="Upload, parse, and sync a timetable PDF")
async def sync_schedules(
    file: UploadFile = File(..., description="The timetable PDF to import."),
    week_start: str | None = Form(
        None, description="ISO Monday anchoring alternating Q1/Q2 weeks."
    ),
    replace_existing: bool = Form(
        False, description="Replace every stored session instead of merging."
    ),
    sync_mode: Literal["merge", "replace"] = Form(
        "merge", description="Sync mode; 'replace' clears older sessions."
    ),
) -> dict[str, Any]:
    """Validate an uploaded PDF, parse it, and store the result locally."""
    anchor = (week_start or DEFAULT_WEEK_START).strip()
    try:
        date.fromisoformat(anchor)
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="week_start must be an ISO date (YYYY-MM-DD)."
        ) from exc

    data = await file.read()
    try:
        display_name = validate_pdf_upload(
            filename=file.filename, content_type=file.content_type, data=data
        )
    except TimetableUploadError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    temporary_path = await asyncio.to_thread(write_temporary_pdf, data, display_name)
    replace = replace_existing or sync_mode == "replace"

    try:
        try:
            parsed = await asyncio.to_thread(
                parse_timetable_pdf,
                temporary_path,
                source_name=display_name,
                week_start_override=anchor,
            )
        except TimetableParseError as exc:
            raise HTTPException(
                status_code=422, detail=f"Could not parse timetable PDF: {exc}"
            ) from exc
        except Exception as exc:
            logger.exception("Unexpected timetable parse failure during sync")
            raise HTTPException(
                status_code=500, detail=f"Unexpected parser failure: {exc}"
            ) from exc

        try:
            storage = await upsert_schedules(parsed, replace_existing=replace)
        except ScheduleStoreError as exc:
            raise HTTPException(
                status_code=503,
                detail=f"Schedules could not be stored. Check MongoDB Atlas: {exc}",
            ) from exc

        effective_week_start = parsed.get("week_start") or anchor
        room_count = len(
            {
                str(entry["room"]).strip()
                for entry in flatten_entries(parsed)
                if entry.get("room") and str(entry["room"]).strip()
            }
        )

        return {
            "status": "success",
            "message": "Timetable uploaded, parsed, and synchronised",
            "source_file": display_name,
            "week_start": effective_week_start,
            "active_week": _active_week(effective_week_start),
            "sync_mode": "replace" if replace else "merge",
            "replace_existing": replace,
            "class_count": parsed["class_count"],
            "room_count": room_count,
            "entry_count": parsed["entry_count"],
            "synced_at": storage.get("synced_at"),
            "snapshot": snapshot_file_status(),
            "warnings": parsed["warnings"],
            "storage": storage,
        }
    finally:
        await asyncio.to_thread(remove_temporary_pdf, temporary_path)


@router.get("/snapshot", summary="Serve the local schedule JSON snapshot")
async def schedule_snapshot() -> dict[str, Any]:
    """Serve the normalized snapshot, rebuilding it from MongoDB if needed."""
    snapshot = read_snapshot()
    if snapshot:
        return snapshot

    try:
        return await refresh_snapshot_from_mongo()
    except ScheduleStoreError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Schedule snapshot is unavailable: {exc}",
        ) from exc


@router.get("/status", summary="Check how many schedules are stored")
async def schedules_status() -> dict[str, Any]:
    """Return a small summary of the MongoDB ``schedules`` collection."""
    try:
        entry_count = await count_schedules()
        rooms = await distinct_rooms()
        week_start = await get_week_start()
    except ScheduleStoreError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"MongoDB schedules are unavailable: {exc}",
        ) from exc

    return {
        "collection": "schedules",
        "entry_count": entry_count,
        "week_start": week_start,
        "rooms": rooms,
        "ready": entry_count > 0,
    }


@router.get(
    "/sync/status",
    response_model=TimetableSyncStatusResponse,
    summary="Read the current timetable sync status",
)
async def timetable_sync_status() -> TimetableSyncStatusResponse:
    """Return sync metadata for the Timetable Sync workspace view."""
    try:
        entry_count = await count_schedules()
        rooms = await distinct_rooms()
        classes = await distinct_classes()
        stored_week_start = await get_week_start()
        metadata = await latest_sync_metadata()
    except ScheduleStoreError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"MongoDB schedules are unavailable: {exc}",
        ) from exc

    week_start = stored_week_start or DEFAULT_WEEK_START
    warnings: list[str] = []
    try:
        active_week = calculate_active_week(date.today(), week_start)
    except ValueError:
        active_week = calculate_active_week(date.today(), DEFAULT_WEEK_START)
        warnings.append(
            f"Stored week start '{week_start}' is invalid; using {DEFAULT_WEEK_START}."
        )

    if entry_count == 0:
        warnings.append("No timetable sessions are stored yet.")

    snapshot = snapshot_file_status()
    if snapshot["status"] != "ready":
        warnings.append("The local JSON snapshot will be rebuilt from MongoDB.")

    return TimetableSyncStatusResponse.model_validate(
        {
            "status": "ready" if entry_count > 0 else "empty",
            "week_start": week_start,
            "active_week": active_week,
            "last_synced_at": metadata.get("last_synced_at") if metadata else None,
            "source_file": metadata.get("source_file") if metadata else None,
            "counts": {
                "classes": len(classes),
                "rooms": len(rooms),
                "sessions": entry_count,
            },
            "ready": entry_count > 0,
            "snapshot": snapshot,
            "warnings": warnings,
        }
    )

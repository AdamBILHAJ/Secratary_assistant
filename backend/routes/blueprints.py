"""Durable blueprint catalog and upload endpoints."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from routes.auth import get_current_user
from services import blueprint_service

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/blueprints",
    tags=["blueprints"],
    dependencies=[Depends(get_current_user)],
)

MAX_UPLOAD_BYTES = 25 * 1024 * 1024


class BlueprintUploadResponse(BaseModel):
    status: str
    id: str
    name: str
    filename: str
    title: str
    description: str
    location: str
    format: str
    size_bytes: int
    overwritten: bool


@router.get("", summary="List bundled and MongoDB-backed blueprints")
async def get_blueprints() -> dict[str, Any]:
    """Return every durable and bundled template without loading payloads."""
    blueprints = await blueprint_service.list_blueprints()
    return {
        "count": len(blueprints),
        "allowlisted": True,
        "blueprints": blueprints,
        "storage": "mongodb+filesystem",
        "upload_directory": "mongodb:blueprints",
    }


@router.post(
    "",
    response_model=BlueprintUploadResponse,
    status_code=201,
    summary="Upload a durable .docx/.pptx/.xlsx blueprint",
)
@router.post(
    "/upload",
    response_model=BlueprintUploadResponse,
    status_code=201,
    summary="Upload a durable .docx/.pptx/.xlsx blueprint (alias)",
    include_in_schema=False,
)
async def upload_blueprint(
    file: UploadFile = File(..., description="A Word, PowerPoint or Excel template."),
    overwrite: bool = Query(
        default=False,
        description="Replace an existing MongoDB blueprint with the same filename.",
    ),
) -> BlueprintUploadResponse:
    """Validate a template and persist its bytes in MongoDB."""
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"Blueprint exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit.",
        )

    try:
        filename = await asyncio.to_thread(blueprint_service.safe_filename, file.filename)
        fmt = await asyncio.to_thread(
            blueprint_service.validate_blueprint_bytes, content, filename
        )
    except blueprint_service.BlueprintValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        entry = await blueprint_service.save_blueprint(
            content,
            filename,
            title=None,
            description=(
                f"Modèle {fmt.upper()} importé et stocké durablement dans MongoDB."
            ),
            overwrite=overwrite,
        )
    except blueprint_service.BlueprintStorageError as exc:
        logger.exception("Could not persist uploaded blueprint")
        raise HTTPException(
            status_code=503, detail=f"Could not store the blueprint: {exc}"
        ) from exc

    return BlueprintUploadResponse(
        status="uploaded",
        id=entry["id"],
        name=entry["name"],
        filename=entry["filename"],
        title=entry["title"],
        description=entry["description"],
        location=entry["location"],
        format=entry["format"],
        size_bytes=entry["size_bytes"],
        overwritten=overwrite,
    )


@router.get(
    "/{blueprint_id}/download",
    summary="Download a blueprint payload",
    response_class=Response,
)
async def download_blueprint(blueprint_id: str) -> Response:
    """Stream a bundled or MongoDB-backed blueprint payload."""
    try:
        entry = await blueprint_service.load_blueprint(blueprint_id)
    except blueprint_service.BlueprintStorageError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if entry is None:
        raise HTTPException(status_code=404, detail="Blueprint not found.")

    if entry.get("storage") == "mongodb":
        content = bytes(entry.get("content") or b"")
    else:
        try:
            content = await asyncio.to_thread(Path(entry["path"]).read_bytes)
        except OSError as exc:
            raise HTTPException(
                status_code=404, detail=f"Blueprint file is unavailable: {exc}"
            ) from exc

    return Response(
        content=content,
        media_type=blueprint_service.media_type_for(entry.get("filename")),
        headers={
            "Content-Disposition": f'attachment; filename="{entry["filename"]}"'
        },
    )


@router.delete("/{blueprint_id}", summary="Delete a MongoDB-backed blueprint")
async def delete_blueprint(blueprint_id: str) -> dict[str, Any]:
    """Delete an uploaded template; bundled files are never removed."""
    try:
        deleted = await blueprint_service.delete_blueprint(blueprint_id)
    except blueprint_service.BlueprintStorageError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Blueprint not found in MongoDB (bundled templates are read-only).",
        )
    return {"status": "deleted", "id": blueprint_id}

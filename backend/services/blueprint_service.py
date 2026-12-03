"""Durable blueprint storage with ephemeral ``/tmp`` materialization.

Uploaded Word, PowerPoint and Excel templates are stored as binary payloads in
MongoDB together with their metadata. The filesystem is only used as a
short-lived cache when a generator needs a real path: bytes are materialized in
``/tmp`` and the temporary directory is always removed afterwards.

Bundled templates that ship inside ``backend/blueprints`` remain supported.
Custom uploads take precedence and are visible on every cold start, instance
and redeploy because MongoDB is the source of truth.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import re
import tempfile
import unicodedata
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Iterator

from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pymongo.errors import PyMongoError

from database import get_collection
from services import doc_generator

logger = logging.getLogger(__name__)

BLUEPRINTS_COLLECTION = "blueprints"
SUPPORTED_FORMATS: tuple[str, ...] = ("docx", "pptx", "xlsx")
TEMP_ROOT = Path("/tmp") if Path("/tmp").is_dir() else Path(tempfile.gettempdir())
MATERIALIZED_ROOT = TEMP_ROOT / "shift"

_MEDIA_TYPES = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


class BlueprintError(RuntimeError):
    """Base class for durable blueprint operations."""


class BlueprintStorageError(BlueprintError):
    """Raised when MongoDB cannot persist or return blueprint bytes."""


class BlueprintValidationError(ValueError):
    """Raised when an uploaded blueprint is empty or cannot be parsed."""


def _utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _normalize(value: str | None) -> str:
    decomposed = unicodedata.normalize("NFKD", value or "")
    ascii_text = decomposed.encode("ascii", "ignore").decode("ascii")
    return re.sub(r"\s+", " ", ascii_text).strip().lower()


def _slugify(value: str | None) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", _normalize(value)).strip("-")
    return slug or "blueprint"


def blueprint_format(filename: str | None) -> str:
    """Return the supported format for a filename, or raise."""
    suffix = Path(str(filename or "")).suffix.casefold().lstrip(".")
    if suffix not in SUPPORTED_FORMATS:
        allowed = ", ".join(f".{item}" for item in SUPPORTED_FORMATS)
        raise BlueprintValidationError(
            f"Unsupported blueprint type. Allowed extensions: {allowed}."
        )
    return suffix


def safe_filename(filename: str | None) -> str:
    """Return a safe basename with a canonical lowercase extension."""
    name = Path(str(filename or "").replace("\\", "/")).name.strip()
    if not name or name in {".", ".."}:
        raise BlueprintValidationError("A blueprint filename is required.")
    fmt = blueprint_format(name)
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    stem = Path(name).stem.strip(" .") or "blueprint"
    return f"{stem[:170]}.{fmt}"


def media_type_for(filename: str | None) -> str:
    try:
        return _MEDIA_TYPES[blueprint_format(filename)]
    except (BlueprintValidationError, KeyError):
        return "application/octet-stream"


def validate_blueprint_bytes(content: bytes, filename: str | None) -> str:
    """Validate an uploaded payload and return its canonical format."""
    fmt = blueprint_format(filename)
    if not content:
        raise BlueprintValidationError("The uploaded blueprint is empty.")

    try:
        if fmt == "docx":
            document = Document(io.BytesIO(content))
            _ = document.paragraphs
            _ = document.tables
        elif fmt == "pptx":
            presentation = Presentation(io.BytesIO(content))
            _ = presentation.slides
        else:
            workbook = load_workbook(io.BytesIO(content), read_only=True)
            try:
                _ = workbook.sheetnames
            finally:
                workbook.close()
    except Exception as exc:
        raise BlueprintValidationError(
            f"Not a valid .{fmt} file: {type(exc).__name__}: {exc}"
        ) from exc
    return fmt


def _summarize_content(content: bytes, fmt: str) -> dict[str, Any]:
    """Build a compact, routing-friendly summary without writing a file."""
    summary: dict[str, Any] = {
        "headings": [],
        "tables": [],
        "paragraph_count": 0,
        "table_count": 0,
    }
    try:
        if fmt == "docx":
            document = Document(io.BytesIO(content))
            headings: list[str] = []
            for paragraph in document.paragraphs:
                text = paragraph.text.strip()
                if not text:
                    continue
                style = (paragraph.style.name or "").lower() if paragraph.style else ""
                if (
                    style in {"title", "heading 1", "heading 2"}
                    or (text.isupper() and 3 <= len(text) <= 100)
                ) and text not in headings:
                    headings.append(text[:140])
                if len(headings) >= 8:
                    break
            summary.update(
                {
                    "headings": headings,
                    "tables": [
                        {
                            "index": index,
                            "header": [
                                cell.text.strip()[:80] for cell in table.rows[0].cells
                            ]
                            if table.rows
                            else [],
                            "row_count": max(len(table.rows) - 1, 0),
                            "column_count": len(table.columns),
                            "kind": "table",
                        }
                        for index, table in enumerate(document.tables)
                    ],
                    "paragraph_count": len(document.paragraphs),
                    "table_count": len(document.tables),
                }
            )
        elif fmt == "pptx":
            presentation = Presentation(io.BytesIO(content))
            titles: list[str] = []
            table_count = 0
            for slide in presentation.slides:
                for shape in slide.shapes:
                    if getattr(shape, "has_table", False):
                        table_count += 1
                    if getattr(shape, "has_text_frame", False):
                        text = shape.text_frame.text.strip()
                        if text and text not in titles:
                            titles.append(text[:140])
                if len(titles) >= 8:
                    break
            summary.update(
                {
                    "headings": titles,
                    "paragraph_count": len(presentation.slides),
                    "table_count": table_count,
                    "slides": len(presentation.slides),
                }
            )
        else:
            workbook = load_workbook(io.BytesIO(content), read_only=True)
            try:
                sheets = list(workbook.sheetnames)
            finally:
                workbook.close()
            summary.update(
                {
                    "headings": sheets[:8],
                    "paragraph_count": len(sheets),
                    "sheets": sheets,
                }
            )
    except Exception as exc:  # summaries are best-effort metadata
        logger.debug("Could not summarize blueprint: %s", exc)
    return summary


def _public_entry(document: dict[str, Any]) -> dict[str, Any]:
    """Strip the binary payload and normalize metadata for API responses."""
    identifier = str(document.get("id") or document.get("_id") or "")
    filename = str(document.get("filename") or "")
    title = str(document.get("title") or Path(filename).stem or identifier)
    updated_at = document.get("updated_at") or document.get("uploaded_at")
    return {
        "id": identifier,
        "name": title,
        "filename": filename,
        "title": title,
        "description": str(document.get("description") or ""),
        "source": str(document.get("source") or "uploaded"),
        "location": "mongodb",
        "storage": "mongodb",
        "format": str(document.get("format") or blueprint_format(filename)),
        "size_bytes": int(document.get("size_bytes") or 0),
        "modified_at": str(updated_at or _utc_now()),
        "structure": dict(document.get("structure") or {}),
    }


def _collection():
    try:
        return get_collection(BLUEPRINTS_COLLECTION)
    except Exception as exc:  # missing/invalid URI, network, or driver errors
        raise BlueprintStorageError(f"MongoDB blueprint access failed: {exc}") from exc


async def list_stored_blueprints() -> list[dict[str, Any]]:
    """Return metadata for every MongoDB-backed blueprint (no payloads)."""
    try:
        cursor = _collection().find({}, {"content": 0})
        documents = await cursor.to_list(length=None)
    except (PyMongoError, RuntimeError) as exc:
        raise BlueprintStorageError(f"MongoDB blueprint listing failed: {exc}") from exc

    entries = [_public_entry(document) for document in documents]
    entries.sort(key=lambda item: (item["title"].casefold(), item["filename"].casefold()))
    return entries


async def list_blueprints(*, formats: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
    """Return MongoDB uploads plus bundled templates, uploads first.

    A MongoDB outage must not hide the bundled templates, so storage errors are
    logged and the filesystem catalog is still returned.
    """
    try:
        stored = await list_stored_blueprints()
    except BlueprintStorageError as exc:
        logger.warning("MongoDB blueprints unavailable; using bundled templates: %s", exc)
        stored = []
    try:
        bundled = await asyncio.to_thread(doc_generator.list_blueprints)
    except Exception as exc:
        logger.warning("Bundled blueprint listing failed: %s", exc)
        bundled = []

    merged: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_files: set[str] = set()
    for entry in [*stored, *bundled]:
        fmt = str(entry.get("format") or blueprint_format(entry.get("filename")))
        if formats is not None and fmt not in formats:
            continue
        identifier = str(entry.get("id") or "").casefold()
        filename = str(entry.get("filename") or "").casefold()
        if identifier in seen_ids or filename in seen_files:
            continue
        seen_ids.add(identifier)
        seen_files.add(filename)
        merged.append({**entry, "format": fmt})

    merged.sort(key=lambda item: (item["title"].casefold(), item["filename"].casefold()))
    return merged


async def _find_stored_meta(reference: str | None) -> dict[str, Any] | None:
    if not reference or not reference.strip():
        return None
    requested = Path(reference.strip()).name
    requested_filename = (
        requested if Path(requested).suffix else f"{requested}.docx"
    )
    requested_stem = Path(requested_filename).stem.casefold()
    key = reference.strip().casefold()

    documents = await list_stored_blueprints()
    for entry in documents:
        if entry["id"].casefold() == key:
            return entry
    for entry in documents:
        if entry["filename"].casefold() == requested_filename.casefold():
            return entry
    for entry in documents:
        if Path(entry["filename"]).stem.casefold() == requested_stem:
            return entry
    for entry in documents:
        if entry["title"].casefold() == key:
            return entry
    for entry in documents:
        if requested_stem in Path(entry["filename"]).stem.casefold():
            return entry
    return None


async def load_blueprint(reference: str | None) -> dict[str, Any] | None:
    """Load a blueprint's metadata and bytes, or its filesystem path."""
    storage_error: BlueprintStorageError | None = None
    try:
        meta = await _find_stored_meta(reference)
    except BlueprintStorageError as exc:
        storage_error = exc
        logger.warning("MongoDB blueprints unavailable; trying bundled files: %s", exc)
        meta = None

    if meta is not None:
        try:
            document = await _collection().find_one({"_id": meta["id"]})
        except (PyMongoError, RuntimeError) as exc:
            raise BlueprintStorageError(
                f"MongoDB blueprint read failed: {exc}"
            ) from exc
        if not document:
            return None
        content = document.get("content") or b""
        return {
            **_public_entry(document),
            "content": bytes(content),
            "path": None,
        }

    try:
        entry = await asyncio.to_thread(doc_generator.resolve_blueprint_entry, reference)
    except Exception:
        if storage_error is not None:
            raise storage_error
        # Preserve the explicit not-found/not-allowed error classes for routes.
        raise
    if entry is None:
        return None
    return {
        **entry,
        "storage": "filesystem",
        "format": blueprint_format(entry.get("filename")),
        "content": None,
    }


async def resolve_blueprint_entry(reference: str | None) -> dict[str, Any] | None:
    """Resolve an id/filename/stem/title against MongoDB and bundled files."""
    storage_error: BlueprintStorageError | None = None
    try:
        meta = await _find_stored_meta(reference)
    except BlueprintStorageError as exc:
        storage_error = exc
        logger.warning("MongoDB blueprints unavailable; trying bundled files: %s", exc)
        meta = None
    if meta is not None:
        return meta
    try:
        return await asyncio.to_thread(doc_generator.resolve_blueprint_entry, reference)
    except Exception:
        if storage_error is not None:
            raise storage_error
        raise


def _unique_identifier(base: str, existing_ids: set[str]) -> str:
    identifier = base
    suffix = 2
    while identifier.casefold() in existing_ids:
        identifier = f"{base}-{suffix}"
        suffix += 1
    return identifier


def _unique_filename(filename: str, existing_files: set[str], *, overwrite: bool) -> str:
    if overwrite or filename.casefold() not in existing_files:
        return filename
    stem = Path(filename).stem
    suffix = Path(filename).suffix
    index = 2
    while f"{stem} ({index}){suffix}".casefold() in existing_files:
        index += 1
    return f"{stem} ({index}){suffix}"


async def save_blueprint(
    content: bytes,
    filename: str | None,
    *,
    title: str | None = None,
    description: str | None = None,
    overwrite: bool = False,
) -> dict[str, Any]:
    """Validate and durably upsert a blueprint payload in MongoDB."""
    fmt = validate_blueprint_bytes(content, filename)
    safe_name = safe_filename(filename)

    try:
        existing_documents = await _collection().find({}, {"content": 0}).to_list(
            length=None
        )
    except (PyMongoError, RuntimeError) as exc:
        raise BlueprintStorageError(f"MongoDB blueprint lookup failed: {exc}") from exc

    existing_by_filename = {
        str(document.get("filename") or "").casefold(): document
        for document in existing_documents
    }
    existing = existing_by_filename.get(safe_name.casefold())
    if existing and not overwrite:
        safe_name = _unique_filename(
            safe_name,
            set(existing_by_filename),
            overwrite=False,
        )

    existing_ids = {str(document.get("id") or "") for document in existing_documents}
    existing_ids.update(
        str(entry.get("id") or "")
        for entry in await asyncio.to_thread(doc_generator.list_blueprints)
    )
    if existing and overwrite:
        identifier = str(existing.get("id") or existing.get("_id"))
    else:
        identifier = _unique_identifier(f"custom-{_slugify(Path(safe_name).stem)}", existing_ids)

    now = _utc_now()
    document = {
        "_id": identifier,
        "id": identifier,
        "filename": safe_name,
        "title": (title or Path(safe_name).stem).strip() or Path(safe_name).stem,
        "description": (description or f"Modèle importé et stocké dans MongoDB ({safe_name}).").strip(),
        "format": fmt,
        "source": "uploaded",
        "size_bytes": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "content": content,
        "structure": _summarize_content(content, fmt),
        "uploaded_at": str(existing.get("uploaded_at")) if existing else now,
        "updated_at": now,
    }

    try:
        await _collection().replace_one({"_id": identifier}, document, upsert=True)
    except (PyMongoError, RuntimeError) as exc:
        raise BlueprintStorageError(f"MongoDB blueprint write failed: {exc}") from exc

    return _public_entry(document)


async def delete_blueprint(reference: str) -> bool:
    """Delete a MongoDB-backed blueprint by id/filename/stem/title."""
    meta = await _find_stored_meta(reference)
    if meta is None:
        return False
    try:
        result = await _collection().delete_one({"_id": meta["id"]})
    except (PyMongoError, RuntimeError) as exc:
        raise BlueprintStorageError(f"MongoDB blueprint delete failed: {exc}") from exc
    return bool(getattr(result, "deleted_count", 0))


@contextmanager
def materialize_blueprint(entry: dict[str, Any]) -> Iterator[Path]:
    """Yield a temporary ``/tmp`` path for a stored blueprint and clean it up.

    Filesystem-backed templates are returned directly. MongoDB payloads are
    written to a private temporary directory that is removed in ``finally``,
    even when document generation raises.
    """
    if entry.get("storage") != "mongodb" and entry.get("path"):
        yield Path(entry["path"])
        return

    content = entry.get("content")
    if not content:
        raise BlueprintStorageError("Blueprint payload is missing from MongoDB.")

    MATERIALIZED_ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix="blueprint-", dir=str(MATERIALIZED_ROOT)
    ) as directory:
        path = Path(directory) / safe_filename(entry.get("filename"))
        try:
            path.write_bytes(bytes(content))
            yield path
        finally:
            path.unlink(missing_ok=True)

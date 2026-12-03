"""Validation and temporary storage for uploaded timetable PDFs."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
PDF_SIGNATURE = b"%PDF-"
ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "application/x-pdf",
    "application/octet-stream",
}

# Vercel exposes an ephemeral, per-instance writable /tmp directory. Uploads
# are parsed immediately and removed in a ``finally`` block by the route.
TEMP_ROOT = Path("/tmp") if Path("/tmp").is_dir() else Path(tempfile.gettempdir())
UPLOAD_TEMP_DIR = TEMP_ROOT / "shift" / "uploads"


class TimetableUploadError(ValueError):
    """Raised when an uploaded file is not an acceptable PDF."""


def validate_pdf_upload(
    *, filename: str | None, content_type: str | None, data: bytes
) -> str:
    """Validate an uploaded PDF and return its safe display filename."""
    name = Path(filename or "").name.strip()
    if not name.lower().endswith(".pdf"):
        raise TimetableUploadError("The selected file must have a .pdf extension.")

    declared_type = (content_type or "").split(";", 1)[0].strip().lower()
    if declared_type and declared_type not in ALLOWED_CONTENT_TYPES:
        raise TimetableUploadError(
            "The selected file is not declared as a PDF document."
        )

    if not data.startswith(PDF_SIGNATURE):
        raise TimetableUploadError(
            "The selected file does not contain a valid PDF header."
        )

    if len(data) > MAX_UPLOAD_BYTES:
        raise TimetableUploadError("The PDF is too large. Maximum size is 25 MB.")

    if not data.strip():
        raise TimetableUploadError("The selected PDF is empty.")

    return name


def write_temporary_pdf(data: bytes, display_name: str) -> Path:
    """Write uploaded bytes to a private ``/tmp`` path for parsing."""
    UPLOAD_TEMP_DIR.mkdir(parents=True, exist_ok=True)

    descriptor, raw_path = tempfile.mkstemp(
        prefix="timetable-", suffix=".pdf", dir=UPLOAD_TEMP_DIR
    )
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
    except Exception:
        Path(raw_path).unlink(missing_ok=True)
        raise

    # The display name is kept in parsed metadata; the temporary path stays
    # unpredictable so uploads can never overwrite project files.
    del display_name
    return Path(raw_path)


def remove_temporary_pdf(path: Path | str | None) -> None:
    """Remove a temporary upload path, ignoring files already removed."""
    if path:
        Path(path).unlink(missing_ok=True)

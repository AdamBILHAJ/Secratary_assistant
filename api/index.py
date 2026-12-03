"""Vercel ASGI entrypoint for the SHIFT FastAPI backend.

Vercel's Python runtime looks for a module-level ``app`` object. The backend
uses absolute imports (``from database import ...``), so ``backend/`` is added
to ``sys.path`` based on this file's location rather than the process working
directory. This keeps the app importable when Vercel runs from a read-only
deployment directory and only ``/tmp`` is writable.
"""

from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from main import app  # noqa: E402,F401  (re-exported for the Vercel runtime)

# Some legacy Vercel Python examples expect ``application``/``handler``.
application = app
handler = app

__all__ = ["app", "application", "handler"]

"""Shared test helpers for applying authenticated FastAPI dependency overrides."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes.auth import get_current_user  # noqa: E402

TEST_ADMIN: dict[str, Any] = {
    "id": "test-admin",
    "username": "volk",
    "email": None,
    "full_name": "Test administrator",
    "role": "admin",
    "status": "active",
}


def apply_test_auth(test_case: Any, app: Any, user: dict[str, Any] | None = None) -> None:
    """Authenticate a ``TestClient`` app for the lifetime of a test."""
    override_user = dict(user or TEST_ADMIN)
    previous = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: override_user

    def restore() -> None:
        if previous is None:
            app.dependency_overrides.pop(get_current_user, None)
        else:
            app.dependency_overrides[get_current_user] = previous

    test_case.addCleanup(restore)

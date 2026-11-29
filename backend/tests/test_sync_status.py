"""Tests for the timetable sync status and trigger endpoints.

Run from the repository root with::

    python -m unittest discover -s backend/tests -v
"""

from __future__ import annotations

import sys
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import routes.schedules as schedules_route  # noqa: E402
from auth_support import apply_test_auth  # noqa: E402
from main import app  # noqa: E402
from services.classroom_availability import (  # noqa: E402
    DEFAULT_WEEK_START,
    calculate_active_week,
)
from services.schedule_store import ScheduleStoreError  # noqa: E402


PARSED_TIMETABLE = {
    "status": "parsed",
    "source_file": "timetable.pdf",
    "class_count": 2,
    "entry_count": 3,
    "week_start": DEFAULT_WEEK_START,
    "warnings": ["page 2: minor warning"],
    "classes": [
        {
            "name": "L1-TI-1",
            "entries": [
                {
                    "entry_key": "l1-a",
                    "class_name": "L1-TI-1",
                    "room": "C9",
                    "week": "Q1",
                },
                {
                    "entry_key": "l1-b",
                    "class_name": "L1-TI-1",
                    "room": "C8",
                    "week": "Q1",
                },
            ],
        },
        {
            "name": "L2-RSI",
            "entries": [
                {
                    "entry_key": "l2-a",
                    "class_name": "L2-RSI",
                    "room": "C9",
                    "week": "Q2",
                }
            ],
        },
    ],
}

STORAGE_RESULT = {
    "collection": "schedules",
    "source_file": "timetable.pdf",
    "entry_count": 3,
    "matched": 1,
    "modified": 1,
    "upserted": 2,
    "deleted": 0,
    "synced_at": "2026-11-29T12:00:00+00:00",
    "snapshot_path": "/tmp/schedule_snapshot.json",
    "snapshot_synced_at": "2026-11-29T12:00:00+00:00",
}

SNAPSHOT_STATUS = {
    "status": "ready",
    "path": "/tmp/schedule_snapshot.json",
    "exists": True,
    "synced_at": "2026-11-29T12:00:00+00:00",
    "sync_version": 1,
    "generated_at": "2026-11-29T12:00:00+00:00",
    "source_file": "timetable.pdf",
    "counts": {"classes": 2, "rooms": 2, "sessions": 3},
}

PDF_BYTES = b"%PDF-1.4\n% minimal test header\n%%EOF\n"


class TimetableSyncEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        apply_test_auth(self, app)

    def test_sync_status_ready(self) -> None:
        with (
            patch.object(schedules_route, "count_schedules", return_value=42),
            patch.object(
                schedules_route, "distinct_rooms", return_value=["C8", "C9"]
            ),
            patch.object(
                schedules_route,
                "distinct_classes",
                return_value=["L1-TI-1", "L2-RSI"],
            ),
            patch.object(
                schedules_route, "get_week_start", return_value=DEFAULT_WEEK_START
            ),
            patch.object(
                schedules_route,
                "latest_sync_metadata",
                return_value={
                    "last_synced_at": "2026-11-29T12:00:00+00:00",
                    "source_file": "timetable.pdf",
                },
            ),
            patch.object(
                schedules_route,
                "snapshot_file_status",
                return_value=SNAPSHOT_STATUS,
            ),
        ):
            response = self.client.get("/api/schedules/sync/status")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["status"], "ready")
        self.assertTrue(body["ready"])
        self.assertEqual(body["week_start"], DEFAULT_WEEK_START)
        self.assertEqual(
            body["active_week"],
            calculate_active_week(date.today(), DEFAULT_WEEK_START),
        )
        self.assertEqual(
            body["counts"], {"classes": 2, "rooms": 2, "sessions": 42}
        )
        self.assertEqual(body["last_synced_at"], "2026-11-29T12:00:00+00:00")
        self.assertEqual(body["source_file"], "timetable.pdf")
        self.assertEqual(body["warnings"], [])

    def test_sync_status_empty(self) -> None:
        with (
            patch.object(schedules_route, "count_schedules", return_value=0),
            patch.object(schedules_route, "distinct_rooms", return_value=[]),
            patch.object(schedules_route, "distinct_classes", return_value=[]),
            patch.object(schedules_route, "get_week_start", return_value=None),
            patch.object(schedules_route, "latest_sync_metadata", return_value=None),
            patch.object(
                schedules_route,
                "snapshot_file_status",
                return_value={
                    **SNAPSHOT_STATUS,
                    "status": "missing",
                    "exists": False,
                    "synced_at": None,
                    "sync_version": None,
                    "counts": {"classes": 0, "rooms": 0, "sessions": 0},
                },
            ),
        ):
            response = self.client.get("/api/schedules/sync/status")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["status"], "empty")
        self.assertFalse(body["ready"])
        self.assertEqual(body["week_start"], DEFAULT_WEEK_START)
        self.assertIsNone(body["last_synced_at"])
        self.assertEqual(
            body["counts"], {"classes": 0, "rooms": 0, "sessions": 0}
        )
        self.assertIn("No timetable sessions", " ".join(body["warnings"]))

    def test_sync_status_store_failure(self) -> None:
        with patch.object(
            schedules_route,
            "count_schedules",
            side_effect=ScheduleStoreError("connection lost"),
        ):
            response = self.client.get("/api/schedules/sync/status")

        self.assertEqual(response.status_code, 503)
        self.assertIn("connection lost", response.json()["detail"])

    def test_sync_trigger_returns_counts_and_active_week(self) -> None:
        captured: dict[str, object] = {}

        def fake_parse(path, **kwargs):
            captured["path"] = Path(path)
            captured["kwargs"] = kwargs
            self.assertTrue(Path(path).is_file())
            return PARSED_TIMETABLE

        with (
            patch.object(
                schedules_route, "parse_timetable_pdf", side_effect=fake_parse
            ),
            patch.object(
                schedules_route, "upsert_schedules", return_value=STORAGE_RESULT
            ) as upsert,
            patch.object(
                schedules_route,
                "snapshot_file_status",
                return_value=SNAPSHOT_STATUS,
            ),
        ):
            response = self.client.post(
                "/api/schedules/sync",
                files={
                    "file": ("timetable.pdf", PDF_BYTES, "application/pdf")
                },
                data={"week_start": DEFAULT_WEEK_START, "replace_existing": "false"},
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["status"], "success")
        self.assertEqual(body["source_file"], "timetable.pdf")
        self.assertEqual(body["week_start"], DEFAULT_WEEK_START)
        self.assertEqual(
            body["active_week"],
            calculate_active_week(date.today(), DEFAULT_WEEK_START),
        )
        self.assertEqual(body["sync_mode"], "merge")
        self.assertEqual(body["class_count"], 2)
        self.assertEqual(body["room_count"], 2)
        self.assertEqual(body["entry_count"], 3)
        self.assertEqual(body["synced_at"], STORAGE_RESULT["synced_at"])
        self.assertEqual(body["snapshot"], SNAPSHOT_STATUS)
        self.assertEqual(body["storage"], STORAGE_RESULT)
        self.assertEqual(captured["kwargs"]["source_name"], "timetable.pdf")
        self.assertEqual(
            captured["kwargs"]["week_start_override"], DEFAULT_WEEK_START
        )
        self.assertFalse(Path(captured["path"]).exists())
        upsert.assert_called_once_with(PARSED_TIMETABLE, replace_existing=False)


if __name__ == "__main__":
    unittest.main()

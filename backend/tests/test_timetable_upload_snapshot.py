"""Tests for PDF upload sync and the MongoDB-to-JSON schedule cache.

Run from the repository root with::

    python -m unittest discover -s backend/tests -v
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from pymongo import ReplaceOne

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import routes.schedules as schedules_route  # noqa: E402
import services.schedule_query as schedule_query  # noqa: E402
from auth_support import apply_test_auth  # noqa: E402
import services.schedule_store as schedule_store  # noqa: E402
from main import app  # noqa: E402
from services.classroom_availability import DEFAULT_WEEK_START  # noqa: E402

PDF_BYTES = b"%PDF-1.4\n% minimal timetable test header\n%%EOF\n"

PARSED_TIMETABLE = {
    "status": "parsed",
    "source_file": "timetable.pdf",
    "class_count": 2,
    "entry_count": 3,
    "week_start": DEFAULT_WEEK_START,
    "warnings": [],
    "classes": [
        {
            "name": "L1-TI-1",
            "entries": [
                {
                    "entry_key": "l1-a",
                    "class_name": "L1-TI-1",
                    "day": "lundi",
                    "time_slot": "10:15-11:45",
                    "slots": ["10:15-11:45"],
                    "subject": "Réseaux",
                    "teacher": "Dupont",
                    "room": "C9",
                    "week": "Q2",
                    "group": "G2",
                    "source_file": "timetable.pdf",
                    "week_start": DEFAULT_WEEK_START,
                },
                {
                    "entry_key": "l1-b",
                    "class_name": "L1-TI-1",
                    "day": "mardi",
                    "time_slot": "08:30-10:00",
                    "slots": ["08:30-10:00"],
                    "subject": "Math",
                    "teacher": "Martin",
                    "room": "I1",
                    "week": "Q1",
                    "group": "G1",
                    "source_file": "timetable.pdf",
                    "week_start": DEFAULT_WEEK_START,
                },
            ],
        },
        {
            "name": "L2-RSI",
            "entries": [
                {
                    "entry_key": "l2-a",
                    "class_name": "L2-RSI",
                    "day": "lundi",
                    "time_slot": "10:15-11:45",
                    "slots": ["10:15-11:45"],
                    "subject": "BD",
                    "teacher": "Curie",
                    "room": "C8",
                    "week": None,
                    "source_file": "timetable.pdf",
                    "week_start": DEFAULT_WEEK_START,
                }
            ],
        },
    ],
}

STORAGE_RESULT = {
    "collection": "schedules",
    "source_file": "timetable.pdf",
    "entry_count": 3,
    "matched": 0,
    "modified": 0,
    "upserted": 3,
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
    "counts": {"classes": 2, "rooms": 3, "sessions": 3},
}


def _matches(document: dict, query: dict) -> bool:
    """Evaluate the small MongoDB operator subset used by the store."""
    for field, condition in query.items():
        value = document.get(field)
        if isinstance(condition, dict):
            for operator, expected in condition.items():
                if operator == "$options":
                    continue
                if operator == "$regex":
                    flags = (
                        re.IGNORECASE
                        if "i" in str(condition.get("$options", ""))
                        else 0
                    )
                    if not re.search(str(expected), str(value or ""), flags):
                        return False
                elif operator == "$in":
                    candidates = value if isinstance(value, list) else [value]
                    if not any(candidate in expected for candidate in candidates):
                        return False
                elif operator == "$nin":
                    candidates = value if isinstance(value, list) else [value]
                    if any(candidate in expected for candidate in candidates):
                        return False
                elif operator == "$exists":
                    if (field in document) != bool(expected):
                        return False
                elif operator == "$ne":
                    if value == expected:
                        return False
                elif value != expected:
                    return False
        elif value != condition:
            return False
    return True


class FakeCursor:
    def __init__(self, documents: list[dict]):
        self._documents = list(documents)

    def sort(self, field: str, direction: int):
        self._documents.sort(
            key=lambda item: str(item.get(field) or ""), reverse=direction < 0
        )
        return self

    def limit(self, limit: int):
        self._documents = self._documents[:limit]
        return self

    async def to_list(self, length=None):  # noqa: ANN001
        return [dict(item) for item in self._documents]


class FakeCollection:
    def __init__(self, documents: list[dict] | None = None):
        self.documents = [dict(item) for item in (documents or [])]

    async def create_index(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None

    async def bulk_write(self, operations: list[ReplaceOne], ordered=False):
        for operation in operations:
            key = operation._filter["entry_key"]  # noqa: SLF001
            document = dict(operation._doc)  # noqa: SLF001
            for index, existing in enumerate(self.documents):
                if existing.get("entry_key") == key:
                    self.documents[index] = document
                    break
            else:
                self.documents.append(document)
        return SimpleNamespace(
            matched_count=0, modified_count=0, upserted_count=len(operations)
        )

    async def delete_many(self, query: dict):
        before = len(self.documents)
        self.documents = [
            item for item in self.documents if not _matches(item, query)
        ]
        return SimpleNamespace(deleted_count=before - len(self.documents))

    def find(self, query: dict, projection=None):  # noqa: ANN001
        return FakeCursor(
            [item for item in self.documents if _matches(item, query)]
        )

    async def distinct(self, field: str):
        return sorted(
            {
                str(item[field])
                for item in self.documents
                if item.get(field) is not None
            }
        )


class TimetableUploadSnapshotTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        apply_test_auth(self, app)
        self._root = Path(tempfile.mkdtemp(prefix="timetable-upload-"))
        self._snapshot_path = self._root / "schedule_snapshot.json"
        environment = patch.dict(
            os.environ,
            {"SCHEDULE_SNAPSHOT_PATH": str(self._snapshot_path)},
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.addCleanup(shutil.rmtree, self._root, ignore_errors=True)

    def _upload(self, name="timetable.pdf", data=PDF_BYTES, content_type="application/pdf"):
        return {
            "file": (name, data, content_type),
        }

    def test_upload_sync_validates_parses_and_removes_temporary_file(self) -> None:
        captured: dict[str, object] = {}

        def fake_parse(path, **kwargs):  # noqa: ANN003
            captured["path"] = Path(path)
            captured["kwargs"] = kwargs
            self.assertTrue(Path(path).is_file())
            self.assertEqual(Path(path).read_bytes(), PDF_BYTES)
            return PARSED_TIMETABLE

        def fake_upsert(parsed, *, replace_existing):  # noqa: ANN001
            captured["replace_existing"] = replace_existing
            return STORAGE_RESULT

        with (
            patch.object(
                schedules_route, "parse_timetable_pdf", side_effect=fake_parse
            ),
            patch.object(schedules_route, "upsert_schedules", side_effect=fake_upsert),
            patch.object(
                schedules_route,
                "snapshot_file_status",
                return_value=SNAPSHOT_STATUS,
            ),
        ):
            response = self.client.post(
                "/api/schedules/sync",
                files=self._upload(),
                data={"week_start": DEFAULT_WEEK_START, "replace_existing": "true"},
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["source_file"], "timetable.pdf")
        self.assertEqual(body["sync_mode"], "replace")
        self.assertTrue(body["replace_existing"])
        self.assertEqual(body["snapshot"], SNAPSHOT_STATUS)
        self.assertEqual(captured["kwargs"]["source_name"], "timetable.pdf")
        self.assertEqual(
            captured["kwargs"]["week_start_override"], DEFAULT_WEEK_START
        )
        self.assertTrue(captured["replace_existing"])
        self.assertFalse(Path(captured["path"]).exists())

    def test_upload_rejects_non_pdf_files_and_bad_dates(self) -> None:
        cases = [
            self._upload(name="timetable.txt"),
            self._upload(data=b"not a pdf"),
            self._upload(content_type="text/plain"),
        ]
        for files in cases:
            response = self.client.post("/api/schedules/sync", files=files)
            self.assertEqual(response.status_code, 422, response.text)

        response = self.client.post(
            "/api/schedules/sync",
            files=self._upload(),
            data={"week_start": "07/09/2026"},
        )
        self.assertEqual(response.status_code, 422)

    def test_sync_writes_snapshot_and_queries_read_it_without_mongo(self) -> None:
        collection = FakeCollection()
        with patch.object(
            schedule_store, "get_collection", lambda name: collection
        ):
            storage = asyncio.run(
                schedule_store.upsert_schedules(
                    PARSED_TIMETABLE, replace_existing=True
                )
            )

        self.assertTrue(self._snapshot_path.is_file())
        payload = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["schema_version"], 1)
        self.assertEqual(payload["sync_version"], 1)
        self.assertEqual(payload["week_start"], DEFAULT_WEEK_START)
        self.assertEqual(storage["synced_at"], payload["synced_at"])
        self.assertEqual(payload["counts"]["sessions"], 3)
        self.assertEqual(len(payload["sessions"]), 3)
        self.assertIn("C9", payload["catalog"]["room"])
        self.assertNotIn("Q2", payload["catalog"]["room"])
        self.assertEqual(payload["catalog"]["class_name"], ["L1-TI-1", "L2-RSI"])

        with patch.object(
            schedule_store,
            "get_collection",
            side_effect=AssertionError("Mongo must not be read when cache is valid"),
        ):
            count = asyncio.run(schedule_store.count_schedules())
            rooms = asyncio.run(schedule_store.distinct_rooms())
            sessions = asyncio.run(
                schedule_store.fetch_occupancies(
                    "lundi", ["10:15-11:45"], active_week="Q2"
                )
            )
            query_result = asyncio.run(
                schedule_store.query_schedule_entries(
                    class_name="L1-TI-1", return_meta=True
                )
            )

        self.assertEqual(count, 3)
        self.assertIn("C9", rooms)
        self.assertEqual(
            {item["entry_key"] for item in sessions}, {"l1-a", "l2-a"}
        )
        self.assertEqual(
            {item["entry_key"] for item in query_result["entries"]},
            {"l1-a", "l1-b"},
        )

    def test_invalid_snapshot_is_rebuilt_from_mongo(self) -> None:
        self._snapshot_path.write_text("{not-json", encoding="utf-8")
        collection = FakeCollection(
            [
                {
                    "entry_key": "mongo-1",
                    "class_name": "L3-TI",
                    "room": "E2",
                    "day": "lundi",
                    "slots": ["08:30-10:00"],
                    "week_start": DEFAULT_WEEK_START,
                    "imported_at": "2026-11-29T12:00:00+00:00",
                    "source_file": "timetable.pdf",
                }
            ]
        )

        with patch.object(
            schedule_store, "get_collection", lambda name: collection
        ):
            sessions = asyncio.run(schedule_store.snapshot_sessions())

        self.assertEqual([item["entry_key"] for item in sessions], ["mongo-1"])
        payload = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["counts"]["sessions"], 1)
        self.assertEqual(payload["week_start"], DEFAULT_WEEK_START)

    def test_schedule_query_uses_json_cache(self) -> None:
        with patch.object(
            schedule_store, "get_collection", lambda name: FakeCollection()
        ):
            asyncio.run(schedule_store.upsert_schedules(PARSED_TIMETABLE))

        decision = {
            "action": "check_room_availability",
            "room": "C9",
            "day": "lundi",
            "time_slot": "10:15-11:45",
            "confidence": 0.95,
        }

        with patch.object(
            schedule_store,
            "get_collection",
            side_effect=AssertionError("Mongo must not be read when cache is valid"),
        ):
            result = asyncio.run(
                schedule_query.execute_schedule_query(
                    decision,
                    "Is C9 free on Monday at 10h15-11h45?",
                    known_rooms=["C9"],
                    week_start=DEFAULT_WEEK_START,
                )
            )

        self.assertFalse(result["available"])
        self.assertEqual(len(result["conflicts"]), 1)
        self.assertEqual(result["conflicts"][0]["entry_key"], "l1-a")
        self.assertIn("C9", result["answer"])

    def test_snapshot_endpoint_serves_and_rebuilds_cache(self) -> None:
        with patch.object(
            schedule_store, "get_collection", lambda name: FakeCollection()
        ):
            asyncio.run(schedule_store.upsert_schedules(PARSED_TIMETABLE))

        expected = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        with patch.object(
            schedule_store,
            "get_collection",
            side_effect=AssertionError("Mongo must not be read when cache is valid"),
        ):
            response = self.client.get("/api/schedules/snapshot")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), expected)

        collection = FakeCollection(
            [
                {
                    "entry_key": "mongo-1",
                    "class_name": "L3-TI",
                    "room": "E2",
                    "day": "lundi",
                    "slots": ["08:30-10:00"],
                    "week_start": DEFAULT_WEEK_START,
                    "imported_at": "2026-11-29T12:00:00+00:00",
                    "source_file": "timetable.pdf",
                }
            ]
        )
        self._snapshot_path.write_text("{invalid", encoding="utf-8")
        with patch.object(
            schedule_store, "get_collection", lambda name: collection
        ):
            rebuilt = self.client.get("/api/schedules/snapshot")

        self.assertEqual(rebuilt.status_code, 200)
        self.assertEqual(rebuilt.json()["counts"]["sessions"], 1)
        self.assertEqual(
            rebuilt.json()["sessions"][0]["entry_key"], "mongo-1"
        )


if __name__ == "__main__":
    unittest.main()

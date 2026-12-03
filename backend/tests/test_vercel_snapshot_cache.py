"""Cold-start and stale-cache tests for the ephemeral schedule snapshot."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import services.schedule_store as schedule_store  # noqa: E402
from services.classroom_availability import DEFAULT_WEEK_START  # noqa: E402


def _matches(document: dict, query: dict) -> bool:
    if not query:
        return True
    if "$and" in query:
        return all(_matches(document, item) for item in query["$and"])
    if "$or" in query:
        return any(_matches(document, item) for item in query["$or"])
    for field, condition in query.items():
        value = document.get(field)
        if isinstance(condition, dict):
            if "$regex" in condition:
                flags = (
                    re.IGNORECASE
                    if "i" in str(condition.get("$options", ""))
                    else 0
                )
                if not re.search(str(condition["$regex"]), str(value or ""), flags):
                    return False
            elif "$in" in condition:
                candidates = value if isinstance(value, list) else [value]
                if not any(candidate in condition["$in"] for candidate in candidates):
                    return False
            elif "$exists" in condition:
                if (field in document) != bool(condition["$exists"]):
                    return False
            elif "$ne" in condition:
                if value == condition["$ne"]:
                    return False
            elif value != condition:
                return False
        elif value != condition:
            return False
    return True


class FakeCursor:
    def __init__(self, documents):
        self._documents = [dict(item) for item in documents]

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


class FakeScheduleCollection:
    def __init__(self, documents):
        self.documents = [dict(item) for item in documents]

    def find(self, query, projection=None):  # noqa: ANN001
        return FakeCursor(
            item for item in self.documents if _matches(item, query)
        )

    async def create_index(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None

    async def bulk_write(self, operations, ordered=False):  # noqa: ANN001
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

    async def delete_many(self, query):
        before = len(self.documents)
        self.documents = [
            item for item in self.documents if not _matches(item, query)
        ]
        return SimpleNamespace(deleted_count=before - len(self.documents))


MONGO_DOCUMENTS = [
    {
        "entry_key": "mongo-1",
        "class_name": "L3-TI",
        "room": "E2",
        "day": "lundi",
        "time_slot": "08:30-10:00",
        "slots": ["08:30-10:00"],
        "subject": "Architecture",
        "week_start": DEFAULT_WEEK_START,
        "imported_at": "2026-11-29T12:00:00+00:00",
        "source_file": "timetable.pdf",
    }
]


class ScheduleSnapshotColdStartTests(unittest.TestCase):
    def setUp(self) -> None:
        self._root = Path(tempfile.mkdtemp(prefix="shift-snapshot-", dir="/tmp"))
        self._snapshot_path = self._root / "shift" / "schedule_snapshot.json"
        environment = patch.dict(
            os.environ,
            {
                "SCHEDULE_SNAPSHOT_PATH": str(self._snapshot_path),
                "SCHEDULE_SNAPSHOT_TTL_SECONDS": "3600",
            },
        )
        environment.start()
        self.addCleanup(environment.stop)
        self.addCleanup(shutil.rmtree, self._root, ignore_errors=True)

    def _write_snapshot(self) -> dict:
        snapshot = schedule_store.build_snapshot(
            MONGO_DOCUMENTS,
            synced_at="2026-11-29T12:00:00+00:00",
            source_file="timetable.pdf",
            week_start=DEFAULT_WEEK_START,
        )
        schedule_store.write_snapshot(snapshot)
        return snapshot

    def test_default_snapshot_path_is_under_tmp(self) -> None:
        with patch.dict(os.environ, {"SCHEDULE_SNAPSHOT_PATH": ""}):
            path = schedule_store.snapshot_path()
        self.assertEqual(path, Path("/tmp/shift/schedule_snapshot.json"))
        self.assertTrue(str(path).startswith("/tmp/"))

    def test_relative_override_is_anchored_under_tmp(self) -> None:
        with patch.dict(
            os.environ, {"SCHEDULE_SNAPSHOT_PATH": "shift/custom_snapshot.json"}
        ):
            path = schedule_store.snapshot_path()
        self.assertEqual(path, Path("/tmp/shift/custom_snapshot.json"))

    def test_cold_start_rebuilds_missing_snapshot_from_mongodb(self) -> None:
        self.assertFalse(self._snapshot_path.exists())
        collection = FakeScheduleCollection(MONGO_DOCUMENTS)
        with patch.object(
            schedule_store, "get_collection", lambda name: collection
        ):
            sessions = asyncio.run(schedule_store.snapshot_sessions())

        self.assertEqual([item["entry_key"] for item in sessions], ["mongo-1"])
        self.assertTrue(self._snapshot_path.is_file())
        self.assertTrue(str(self._snapshot_path).startswith("/tmp/"))
        payload = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["counts"]["sessions"], 1)
        self.assertEqual(payload["sessions"][0]["entry_key"], "mongo-1")

    def test_unreadable_snapshot_is_rebuilt(self) -> None:
        self._snapshot_path.parent.mkdir(parents=True, exist_ok=True)
        self._snapshot_path.write_text("{not-json", encoding="utf-8")
        with patch.object(
            schedule_store,
            "get_collection",
            lambda name: FakeScheduleCollection(MONGO_DOCUMENTS),
        ):
            sessions = asyncio.run(schedule_store.snapshot_sessions())

        self.assertEqual([item["entry_key"] for item in sessions], ["mongo-1"])
        payload = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["counts"]["sessions"], 1)

    def test_stale_snapshot_is_rebuilt_by_schedule_queries(self) -> None:
        self._write_snapshot()
        old = time.time() - 10_000
        os.utime(self._snapshot_path, (old, old))

        collection = FakeScheduleCollection(
            [
                {
                    **MONGO_DOCUMENTS[0],
                    "entry_key": "fresh-1",
                    "subject": "Réseaux",
                }
            ]
        )
        with patch.dict(os.environ, {"SCHEDULE_SNAPSHOT_TTL_SECONDS": "1"}):
            with patch.object(
                schedule_store, "get_collection", lambda name: collection
            ):
                result = asyncio.run(
                    schedule_store.query_schedule_entries(
                        class_name="L3-TI", return_meta=True
                    )
                )

        self.assertEqual(
            [item["entry_key"] for item in result["entries"]], ["fresh-1"]
        )
        self.assertGreater(self._snapshot_path.stat().st_mtime, old + 1000)
        payload = json.loads(self._snapshot_path.read_text(encoding="utf-8"))
        self.assertEqual(payload["sessions"][0]["entry_key"], "fresh-1")

    def test_refresh_and_status_use_the_same_snapshot_path(self) -> None:
        collection = FakeScheduleCollection(MONGO_DOCUMENTS)
        with patch.object(
            schedule_store, "get_collection", lambda name: collection
        ):
            refreshed = asyncio.run(schedule_store.refresh_snapshot_from_mongo())

        status = schedule_store.snapshot_file_status()
        self.assertEqual(status["path"], str(self._snapshot_path))
        self.assertEqual(status["path"], str(schedule_store.snapshot_path()))
        self.assertEqual(status["status"], "ready")
        self.assertTrue(status["exists"])
        self.assertEqual(status["synced_at"], refreshed["synced_at"])
        self.assertEqual(status["counts"]["sessions"], 1)

    def test_snapshot_status_reports_stale_cache(self) -> None:
        self._write_snapshot()
        old = time.time() - 10_000
        os.utime(self._snapshot_path, (old, old))
        with patch.dict(os.environ, {"SCHEDULE_SNAPSHOT_TTL_SECONDS": "1"}):
            status = schedule_store.snapshot_file_status()
        self.assertEqual(status["status"], "stale")
        self.assertTrue(status["exists"])


if __name__ == "__main__":
    unittest.main()

"""Tests for unified natural-language room and schedule Q&A.

Run from the repository root with::

    python -m unittest discover -s backend/tests -v
"""

from __future__ import annotations

import asyncio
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

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import routes.schedules as schedules_route  # noqa: E402
import services.gemini_service as gemini_service  # noqa: E402
from auth_support import apply_test_auth  # noqa: E402
import services.schedule_query as schedule_query  # noqa: E402
import services.schedule_store as schedule_store  # noqa: E402
from main import app  # noqa: E402
from services.gemini_service import ScheduleQueryDecision  # noqa: E402

SAMPLE_SESSION = {
    "entry_key": "c9-monday",
    "class_name": "L1-TI-1",
    "day": "lundi",
    "time_slot": "10:15-11:45",
    "start_time": "10:15",
    "end_time": "11:45",
    "slots": ["10:15-11:45"],
    "subject": "Réseaux",
    "teacher": "Dupont",
    "room": "C9",
    "week": "Q2",
    "group": "G2",
}

# Stored with deliberately varied class/subject field names and spellings.
QUERY_SESSIONS = [
    {
        "entry_key": "rsi-bd-1",
        "class_name": "L2-RSI",
        "subject": "Base de Données",
        "teacher": "Martin",
        "day": "lundi",
        "time_slot": "10:15-11:45",
        "start_time": "10:15",
        "end_time": "11:45",
        "room": "C9",
    },
    {
        "entry_key": "rsi-bd-2",
        "class_name": "L2-RSI-2",
        "module": "BD",
        "teacher": "Bernard",
        "day": "mardi",
        "time_slot": "08:30-10:00",
        "start_time": "08:30",
        "end_time": "10:00",
        "room": "C8",
    },
    {
        "entry_key": "l1-reseaux",
        "class_name": "L1-TI-1",
        "subject": "Réseaux",
        "teacher": "Dupont",
        "day": "lundi",
        "time_slot": "10:15-11:45",
        "start_time": "10:15",
        "end_time": "11:45",
        "room": "C9",
    },
    {
        "entry_key": "m1-bd",
        "class_name": "M1-SIR",
        "subject": "Base de Données",
        "teacher": "Curie",
        "day": "mercredi",
        "time_slot": "13:30-15:00",
        "start_time": "13:30",
        "end_time": "15:00",
        "room": "I2",
    },
]


def _matches_schedule_query(document: dict, query: dict) -> bool:
    """Small evaluator for the subset of MongoDB operators the store emits."""
    if not query:
        return True
    if "$and" in query:
        return all(_matches_schedule_query(document, item) for item in query["$and"])
    if "$or" in query:
        return any(_matches_schedule_query(document, item) for item in query["$or"])

    for field, condition in query.items():
        value = document.get(field)
        if isinstance(condition, dict):
            if "$regex" in condition:
                flags = re.IGNORECASE if "i" in str(condition.get("$options", "")) else 0
                if not re.search(condition["$regex"], str(value or ""), flags):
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


class _FakeScheduleCursor:
    def __init__(self, documents):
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
        return [dict(document) for document in self._documents]


class _FakeScheduleCollection:
    def __init__(self, documents):
        self.documents = list(documents)

    def find(self, query, projection=None):  # noqa: ANN001
        return _FakeScheduleCursor(
            [
                document
                for document in self.documents
                if _matches_schedule_query(document, query)
            ]
        )

    async def distinct(self, field: str):
        return sorted(
            {
                document[field]
                for document in self.documents
                if document.get(field) is not None
            }
        )


def _with_gemini_decision(decision: ScheduleQueryDecision, coroutine_factory):
    """Run a coroutine with a stubbed Gemini client returning ``decision``."""

    class Response:
        parsed = decision

    class Models:
        async def generate_content(self, **kwargs):  # noqa: ANN003
            return Response()

    class FakeClient:
        def __init__(self, *args, **kwargs):  # noqa: ANN002, ANN003
            self.aio = SimpleNamespace(models=Models())

    async def fake_vocabulary(*args, **kwargs):  # noqa: ANN002, ANN003
        return {}

    original_client = gemini_service.genai.Client
    gemini_service.genai.Client = FakeClient
    os.environ["GEMINI_API_KEY"] = "test-key"
    try:
        with patch.object(
            schedule_query, "fetch_schedule_vocabulary", fake_vocabulary
        ):
            return asyncio.run(coroutine_factory())
    finally:
        gemini_service.genai.Client = original_client
        os.environ.pop("GEMINI_API_KEY", None)


class ScheduleQueryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        apply_test_auth(self, app)
        self._old_api_key = os.environ.pop("GEMINI_API_KEY", None)
        self._snapshot_dir = Path(tempfile.mkdtemp(prefix="schedule-query-"))
        snapshot_env = patch.dict(
            os.environ,
            {"SCHEDULE_SNAPSHOT_PATH": str(self._snapshot_dir / "snapshot.json")},
        )
        snapshot_env.start()
        self.addCleanup(snapshot_env.stop)
        self.addCleanup(shutil.rmtree, self._snapshot_dir, ignore_errors=True)

    def tearDown(self) -> None:
        if self._old_api_key is not None:
            os.environ["GEMINI_API_KEY"] = self._old_api_key
        else:
            os.environ.pop("GEMINI_API_KEY", None)

    def test_01_route_check_room_availability(self) -> None:
        decision = ScheduleQueryDecision(
            action="check_room_availability",
            room="c9",
            day="Monday",
            time_slot="10h15-11h45",
            confidence=0.95,
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "Is C9 free on Monday at 10h15-11h45?", known_rooms=["C9"]
            ),
        )
        self.assertEqual(result["source"], "gemini")
        routed = result["decision"]
        self.assertEqual(routed["action"], "check_room_availability")
        self.assertEqual(routed["room"], "C9")
        self.assertEqual(routed["day"], "lundi")
        self.assertEqual(routed["time_slot"], "10:15-11:45")
        self.assertIsNone(result["note"])

    def test_02_route_find_available_rooms(self) -> None:
        decision = ScheduleQueryDecision(
            action="find_available_rooms",
            day="mardi",
            time_slot="08:30-10:00",
            week_badge="Q1",
            group="G1",
            confidence=0.93,
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "Find free rooms on Tuesday morning in Q1", known_rooms=["C9"]
            ),
        )
        self.assertEqual(result["source"], "gemini")
        routed = result["decision"]
        self.assertEqual(routed["action"], "find_available_rooms")
        self.assertIsNone(routed["room"])
        self.assertEqual(routed["week_badge"], "Q1")
        self.assertEqual(routed["group"], "G1")

    def test_03_route_query_schedule(self) -> None:
        decision = ScheduleQueryDecision(
            action="query_schedule",
            teacher="Dupont",
            subject="Réseaux",
            confidence=0.91,
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "What does teacher Dupont teach?", known_rooms=["C9"]
            ),
        )
        self.assertEqual(result["source"], "gemini")
        routed = result["decision"]
        self.assertEqual(routed["action"], "query_schedule")
        self.assertEqual(routed["teacher"], "Dupont")
        self.assertEqual(routed["subject"], "Réseaux")

    def test_04_missing_room_is_coerced(self) -> None:
        decision = ScheduleQueryDecision(
            action="check_room_availability",
            day="lundi",
            time_slot="10:15-11:45",
            confidence=0.9,
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "Check room availability on Monday at 10h15-11h45",
                known_rooms=["C9"],
            ),
        )
        self.assertEqual(result["decision"]["action"], "find_available_rooms")
        self.assertIn("no room", result["note"])
        self.assertEqual(result["source"], "gemini")

        # Without any time/day context it becomes a general schedule query.
        decision = ScheduleQueryDecision(
            action="check_room_availability", confidence=0.9
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "Check a room", known_rooms=["C9"]
            ),
        )
        self.assertEqual(result["decision"]["action"], "query_schedule")

    def test_05_low_confidence_uses_deterministic_fallback(self) -> None:
        decision = ScheduleQueryDecision(
            action="find_available_rooms",
            room="Q2",
            confidence=0.2,
        )
        result = _with_gemini_decision(
            decision,
            lambda: schedule_query.route_schedule_query(
                "Is room C9 free on Monday?", known_rooms=["C9"]
            ),
        )
        self.assertEqual(result["source"], "fallback")
        self.assertEqual(result["model"], "fallback")
        self.assertEqual(result["decision"]["action"], "check_room_availability")
        self.assertEqual(result["decision"]["room"], "C9")
        self.assertEqual(result["decision"]["day"], "lundi")

    def test_06_without_api_key_falls_back_deterministically(self) -> None:
        result = asyncio.run(
            schedule_query.route_schedule_query(
                "Find available rooms on Tuesday 8h30-10h00", known_rooms=["C9"]
            )
        )
        self.assertEqual(result["source"], "fallback")
        self.assertIn("GEMINI_API_KEY", result["error"])
        self.assertEqual(result["decision"]["action"], "find_available_rooms")
        self.assertEqual(result["decision"]["day"], "mardi")
        self.assertEqual(result["decision"]["time_slot"], "08:30-10:00")

    def test_07_q2_is_badge_not_physical_room(self) -> None:
        result = asyncio.run(
            schedule_query.route_schedule_query(
                "Is Q2 free on Monday?", known_rooms=["C9"]
            )
        )
        routed = result["decision"]
        self.assertIsNone(routed["room"])
        self.assertEqual(routed["week_badge"], "Q2")
        self.assertEqual(routed["group"], "G2")
        self.assertEqual(routed["action"], "find_available_rooms")

    def test_08_execute_applies_alternating_week(self) -> None:
        captured: dict[str, object] = {}

        async def fake_fetch(day, slots, active_week=None):
            captured.update({"day": day, "slots": slots, "active_week": active_week})
            return [{**SAMPLE_SESSION, "room": "I1"}]

        decision = {
            "action": "check_room_availability",
            "room": "C9",
            "date": "2026-09-14",  # one week after the 2026-09-07 Q1 anchor
            "time_slot": "10:15-11:45",
            "confidence": 0.95,
        }
        with patch.object(schedule_query, "fetch_occupancies", fake_fetch):
            result = asyncio.run(
                schedule_query.execute_schedule_query(
                    decision,
                    "Is C9 free on 2026-09-14 at 10:15-11:45?",
                    known_rooms=["C9", "I1"],
                )
            )

        self.assertEqual(captured["active_week"], "Q2")
        self.assertEqual(captured["day"], "lundi")
        self.assertEqual(result["filters"]["active_week"], "Q2")
        self.assertEqual(result["filters"]["week_start"], "2026-09-07")
        self.assertTrue(result["available"])
        self.assertEqual(result["conflicts"], [])
        self.assertIn("C9", result["answer"])

    def test_09_endpoint_returns_structured_response(self) -> None:
        routed = {
            "decision": {
                "action": "check_room_availability",
                "room": "C9",
                "day": "lundi",
                "time_slot": "10:15-11:45",
                "confidence": 0.95,
            },
            "source": "fallback",
            "model": "fallback",
            "error": "test",
            "note": None,
        }

        async def fake_fetch(day, slots, active_week=None):
            return [SAMPLE_SESSION]

        with (
            patch.object(schedules_route, "load_known_rooms", return_value=["C9"]),
            patch.object(schedules_route, "route_schedule_query", return_value=routed),
            patch.object(schedules_route, "get_week_start", return_value=None),
            patch.object(schedule_query, "fetch_occupancies", fake_fetch),
        ):
            response = self.client.post(
                "/api/schedules/ask",
                json={"prompt": "Is C9 free on Monday at 10:15-11:45?"},
            )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["action"], "check_room_availability")
        self.assertFalse(body["available"])
        self.assertEqual(body["filters"]["room"], "C9")
        self.assertEqual(len(body["conflicts"]), 1)
        self.assertEqual(body["matching_sessions"][0]["subject"], "Réseaux")
        self.assertEqual(body["source"], "fallback")
        self.assertEqual(body["routing_error"], "test")

    def test_10_normalization_and_alias_expansion(self) -> None:
        self.assertEqual(schedule_store.normalize_compare("L2 RSI 2"), "l2 rsi 2")
        self.assertEqual(schedule_store.normalize_compare("L2-RSI-2"), "l2 rsi 2")
        self.assertEqual(schedule_store.normalize_compare("l2_rsi_2"), "l2 rsi 2")
        self.assertEqual(
            schedule_store.normalize_compare("Base de Données"), "base de donnees"
        )

        database_variants = schedule_store.expand_aliases("BD")
        self.assertIn("bd", database_variants)
        self.assertIn("base de donnees", database_variants)
        self.assertIn("sgbd", database_variants)

        class_pattern = schedule_store.normalized_value_regex(
            "L2 RSI 2", anchored=True
        )
        for stored in (
            "L2-RSI",
            "L2-RSI-2",
            "L2 RSI 2",
            "l2_rsi_2",
            "L2RSI2",
        ):
            self.assertIsNotNone(
                re.search(class_pattern, stored, re.IGNORECASE), stored
            )

        subject_pattern = schedule_store.normalized_value_regex(
            "BD", anchored=False
        )
        for stored in (
            "Base de Données",
            "base-de-donnees",
            "Base_de_Donnees",
            "BD",
            "BDD",
            "SGBD",
            "Database",
        ):
            self.assertIsNotNone(
                re.search(subject_pattern, stored, re.IGNORECASE), stored
            )
        self.assertIsNone(re.search(subject_pattern, "Abdel", re.IGNORECASE))

    def test_11_fallback_extracts_spaced_class_and_subject_alias(self) -> None:
        decision = schedule_query._fallback_schedule_decision(
            "who teaches L2 RSI 2 the subject BD"
        )
        self.assertEqual(decision.action, "query_schedule")
        self.assertEqual(decision.class_name, "L2 RSI 2")
        self.assertEqual(decision.subject, "BD")
        self.assertIsNone(decision.teacher)

        decision = schedule_query._fallback_schedule_decision(
            "who teaches L2-RSI-2 the subject Base de Données"
        )
        self.assertEqual(decision.class_name, "L2-RSI-2")
        self.assertEqual(decision.subject, "Base de Données")

        decision = schedule_query._fallback_schedule_decision(
            "who teaches RSI in database"
        )
        self.assertIn("rsi", schedule_store.normalize_compare(decision.class_name))
        self.assertEqual(decision.subject, "BD")

    def test_12_query_matches_spaced_class_and_alias_subject(self) -> None:
        async def run():
            with patch.object(
                schedule_store,
                "get_collection",
                lambda name: _FakeScheduleCollection(QUERY_SESSIONS),
            ):
                return await schedule_store.query_schedule_entries(
                    class_name="L2 RSI 2",
                    subject="BD",
                    return_meta=True,
                )

        result = asyncio.run(run())
        self.assertEqual(
            {document["entry_key"] for document in result["entries"]},
            {"rsi-bd-1", "rsi-bd-2"},
        )
        self.assertFalse(result["relaxed"])

    def test_13_zero_result_uses_controlled_secondary_lookup(self) -> None:
        async def run(class_name: str, subject: str):
            with patch.object(
                schedule_store,
                "get_collection",
                lambda name: _FakeScheduleCollection(QUERY_SESSIONS),
            ):
                return await schedule_store.query_schedule_entries(
                    class_name=class_name,
                    subject=subject,
                    return_meta=True,
                )

        subject_fallback = asyncio.run(run("M1 SIR 9", "BD"))
        self.assertEqual(
            {document["entry_key"] for document in subject_fallback["entries"]},
            {"rsi-bd-1", "rsi-bd-2", "m1-bd"},
        )
        self.assertTrue(subject_fallback["relaxed"])
        self.assertEqual(subject_fallback["relaxed_fields"], ["subject"])
        self.assertIn("combined filters", subject_fallback["relaxed_reason"])

        class_fallback = asyncio.run(run("L2 RSI 2", "Cybersécurité"))
        self.assertEqual(
            {document["entry_key"] for document in class_fallback["entries"]},
            {"rsi-bd-1", "rsi-bd-2"},
        )
        self.assertTrue(class_fallback["relaxed"])
        self.assertEqual(class_fallback["relaxed_fields"], ["class_name"])

    def test_14_execute_answers_spaced_class_and_alias_subject(self) -> None:
        prompt = "who teaches L2 RSI 2 the subject BD"
        decision = schedule_query._fallback_schedule_decision(prompt)

        async def run():
            with patch.object(
                schedule_store,
                "get_collection",
                lambda name: _FakeScheduleCollection(QUERY_SESSIONS),
            ):
                return await schedule_query.execute_schedule_query(
                    decision, prompt, vocabulary={}
                )

        result = asyncio.run(run())
        self.assertEqual(result["filters"]["class_name"], "L2 RSI 2")
        self.assertEqual(result["filters"]["subject"], "BD")
        self.assertEqual(
            {document["entry_key"] for document in result["matching_sessions"]},
            {"rsi-bd-1", "rsi-bd-2"},
        )
        self.assertIn("2 matching schedule entries", result["answer"])
        self.assertFalse(result["relaxed"])

    def test_15_execute_notes_broader_matching_on_zero_result(self) -> None:
        prompt = "who teaches M1 SIR 9 the subject BD"
        decision = {
            "action": "query_schedule",
            "class_name": "M1 SIR 9",
            "subject": "BD",
            "confidence": 0.9,
        }

        async def run():
            with patch.object(
                schedule_store,
                "get_collection",
                lambda name: _FakeScheduleCollection(QUERY_SESSIONS),
            ):
                return await schedule_query.execute_schedule_query(
                    decision, prompt, vocabulary={}
                )

        result = asyncio.run(run())
        self.assertTrue(result["relaxed"])
        self.assertEqual(result["relaxed_fields"], ["subject"])
        self.assertIn("broader matching", result["answer"].lower())
        self.assertIn(
            "m1-bd",
            {document["entry_key"] for document in result["matching_sessions"]},
        )

    def test_16_routing_prompt_includes_known_values(self) -> None:
        prompt = schedule_query._build_schedule_prompt(
            "who teaches L2 RSI 2 the subject BD",
            ["C9"],
            {"class_name": ["L2-RSI-2"], "subject": ["Base de Données"]},
        )
        self.assertIn("known_schedule_values", prompt)
        self.assertIn("L2-RSI-2", prompt)
        self.assertIn("Base de Données", prompt)
        self.assertIn("BDD", prompt)

    def test_17_route_fallback_uses_vocabulary_canonical_values(self) -> None:
        result = asyncio.run(
            schedule_query.route_schedule_query(
                "who teaches L2 RSI 2 the subject BD",
                vocabulary={
                    "class_name": ["L2-RSI-2"],
                    "subject": ["Base de Données"],
                },
            )
        )
        self.assertEqual(result["source"], "fallback")
        self.assertEqual(result["decision"]["class_name"], "L2-RSI-2")
        self.assertEqual(result["decision"]["subject"], "BD")

    def test_18_custom_alias_configuration_is_used(self) -> None:
        with patch.dict(
            os.environ,
            {
                "SCHEDULE_ALIASES_JSON": (
                    '{"ml": ["Machine Learning", "ML", "IA"]}'
                )
            },
        ):
            variants = schedule_store.expand_aliases("ML")
        self.assertIn("machine learning", variants)
        self.assertIn("ia", variants)


if __name__ == "__main__":
    unittest.main()

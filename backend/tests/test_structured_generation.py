"""Tests for structured PowerPoint/Excel planning and deterministic rendering.

Run from the repository root with::

    backend/.venv/bin/python -m unittest discover -s backend/tests -v

Gemini is stubbed with a fake client, so no API key or network access is needed.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from pptx import Presentation

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import services.gemini_service as gemini_service  # noqa: E402
from auth_support import apply_test_auth  # noqa: E402
from main import app  # noqa: E402
from services.gemini_service import (  # noqa: E402
    PptxPlan,
    plan_presentation,
)
from services.structured_builders import (  # noqa: E402
    PPTX_MEDIA_TYPE,
    XLSX_MEDIA_TYPE,
    build_presentation,
    build_spreadsheet,
)


def _fake_client(*, text: str | None = None, parsed: object | None = None) -> type:
    """Build a fake ``genai.Client`` returning one canned Gemini response."""

    class Response:
        pass

    response = Response()
    if text is not None:
        response.text = text
    if parsed is not None:
        response.parsed = parsed

    class Models:
        async def generate_content(self, **kwargs):  # noqa: ANN003
            return response

    class FakeClient:
        def __init__(self, *args, **kwargs):  # noqa: ANN002, ANN003
            self.aio = SimpleNamespace(models=Models())

    return FakeClient


def _pptx_text(content: bytes) -> str:
    presentation = Presentation(BytesIO(content))
    parts: list[str] = []
    for slide in presentation.slides:
        for shape in slide.shapes:
            if shape.has_text_frame:
                parts.append(shape.text_frame.text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    parts.extend(cell.text for cell in row.cells)
    return "\n".join(parts)


class StructuredGenerationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        apply_test_auth(self, app)
        self._old_api_key = os.environ.get("GEMINI_API_KEY")
        os.environ.pop("GEMINI_API_KEY", None)

    def tearDown(self) -> None:
        if self._old_api_key is None:
            os.environ.pop("GEMINI_API_KEY", None)
        else:
            os.environ["GEMINI_API_KEY"] = self._old_api_key

    def test_01_pptx_fenced_json_plan_renders_typed_slides(self) -> None:
        plan = {
            "title": "Audit plan",
            "subtitle": "Quarterly review",
            "slides": [
                {"type": "title", "title": "Audit plan", "subtitle": "Quarterly review"},
                {
                    "type": "bullets",
                    "title": " objectives ",
                    "bullets": ["Review rooms", "Check costs"],
                    "notes": "Keep this brief.",
                },
                {
                    "type": "table",
                    "title": "Budget",
                    "headers": ["Metric", "Value"],
                    "rows": [["Revenue", "42"]],
                },
            ],
        }
        fenced = "```json\n" + json.dumps(plan, ensure_ascii=False) + "\n```"
        os.environ["GEMINI_API_KEY"] = "test-key"
        with mock.patch.object(gemini_service.genai, "Client", _fake_client(text=fenced)):
            response = self.client.post(
                "/api/documents/generate",
                json={
                    "doc_type": "pptx",
                    "prompt": "Create an audit presentation",
                    "output_name": "audit deck.txt",
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith(PPTX_MEDIA_TYPE))
        self.assertEqual(response.headers["X-Doc-Type"], "pptx")
        self.assertEqual(response.headers["X-AI-Source"], "gemini")
        self.assertEqual(response.headers["X-Plan-Slides"], "3")
        # Content-Disposition: attachment; filename="audit deck.pptx"; filename*=UTF-8''audit%20deck.pptx
        cd = response.headers["content-disposition"]
        self.assertIn("audit%20deck.pptx", cd)

        presentation = Presentation(BytesIO(response.content))
        self.assertEqual(len(presentation.slides), 3)
        text = _pptx_text(response.content)
        for expected in ("Audit plan", "Quarterly review", "Review rooms", "Budget", "Revenue"):
            self.assertIn(expected, text)
        notes = presentation.slides[1].notes_slide.notes_text_frame.text
        self.assertIn("Keep this brief.", notes)

    def test_02_xlsx_validated_plan_renders_sheets_and_typed_cells(self) -> None:
        plan = {
            "title": "Facilities budget",
            "sheets": [
                {
                    "name": "Budget/Q1",
                    "headers": ["Item", "Amount"],
                    "rows": [
                        ["Cables", "12"],
                        ["=SUM(1,1)", "3.5"],
                        ["Laptops", 7],
                    ],
                    "summary_row": ["Total", "22.5"],
                },
                {
                    "name": "Budget:Q1",
                    "headers": ["Note"],
                    "rows": [["Second sheet"]],
                    "freeze_header": False,
                    "autofilter": False,
                },
            ],
        }
        os.environ["GEMINI_API_KEY"] = "test-key"
        with mock.patch.object(
            gemini_service.genai, "Client", _fake_client(parsed=plan)
        ):
            response = self.client.post(
                "/api/documents/generate",
                json={"doc_type": "xlsx", "prompt": "Prepare a facilities budget"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith(XLSX_MEDIA_TYPE))
        self.assertEqual(response.headers["X-Doc-Type"], "xlsx")
        self.assertEqual(response.headers["X-AI-Source"], "gemini")
        self.assertEqual(response.headers["X-Plan-Sheets"], "2")

        workbook = load_workbook(BytesIO(response.content))
        self.assertEqual(workbook.sheetnames, ["Budget Q1", "Budget Q1 (2)"])
        self.assertEqual(workbook.properties.title, "Facilities budget")

        first = workbook["Budget Q1"]
        self.assertEqual(first["A1"].value, "Facilities budget")
        self.assertEqual([cell.value for cell in first[3]], ["Item", "Amount"])
        self.assertEqual(first["A4"].value, "Cables")
        self.assertEqual(first["B4"].value, 12)
        self.assertEqual(first["A5"].value, "'=SUM(1,1)")
        self.assertEqual(first["B5"].value, 3.5)
        self.assertEqual(first["B6"].value, 7)
        self.assertEqual([cell.value for cell in first[7]], ["Total", 22.5])
        self.assertEqual(first.freeze_panes, "A4")
        self.assertEqual(first.auto_filter.ref, "A3:B6")

        second = workbook["Budget Q1 (2)"]
        self.assertIsNone(second.freeze_panes)
        self.assertIsNone(second.auto_filter.ref)

    def test_03_invalid_gemini_json_uses_deterministic_fallback(self) -> None:
        os.environ["GEMINI_API_KEY"] = "test-key"
        with mock.patch.object(
            gemini_service.genai, "Client", _fake_client(text="not valid json")
        ):
            response = self.client.post(
                "/api/documents/generate",
                json={"doc_type": "excel", "prompt": "Weekly room bookings"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["X-Doc-Type"], "xlsx")
        self.assertEqual(response.headers["X-AI-Source"], "fallback")
        self.assertEqual(response.headers["X-AI-Model"], "fallback")

        workbook = load_workbook(BytesIO(response.content))
        self.assertIn("Overview", workbook.sheetnames)
        # iter_rows(values_only=True) returns tuples of plain values (not cell objects)
        values = []
        for row in workbook["Overview"].iter_rows(values_only=True):
            for value in row:
                values.append(value)
        flattened = values
        self.assertIn("Weekly room bookings", flattened)
        self.assertTrue(
            response.headers["content-disposition"].find(".xlsx") >= 0
        )

    def test_04_fallback_pptx_plan_uses_schedule_snapshot_rows(self) -> None:
        schedules = [
            {
                "day": "Monday",
                "time_slot": "08:00-10:00",
                "subject": "Networks",
                "teacher": "Smith",
                "room": "I6",
                "week": "Q1",
            }
        ]
        routing = asyncio.run(
            plan_presentation(
                "Timetable handout",
                target_class="L1-TI-1",
                schedules=schedules,
            )
        )
        self.assertEqual(routing["source"], "fallback")
        plan = PptxPlan.model_validate(routing["plan"])
        table_slides = [slide for slide in plan.slides if slide.type == "table"]
        self.assertEqual(len(table_slides), 1)
        self.assertEqual(table_slides[0].rows[0][2], "Networks")

        result = build_presentation(
            routing["plan"],
            prompt="Timetable handout",
            target_class="L1-TI-1",
            schedules=schedules,
        )
        presentation = Presentation(BytesIO(result["content"]))
        self.assertTrue(
            any(
                getattr(shape, "has_table", False)
                and any(cell.text == "Networks" for row in shape.table.rows for cell in row.cells)
                for slide in presentation.slides
                for shape in slide.shapes
            )
        )

    def test_05_builder_sanitizes_sheet_names_and_cell_values(self) -> None:
        plan = {
            "title": "Sanitized workbook",
            "sheets": [
                {
                    "name": "Room:1",
                    "headers": ["Code", "Note"],
                    "rows": [["I6", "café\nlate"]],
                },
                {
                    "name": "Room:1",
                    "headers": ["Code"],
                    "rows": [["I5"]],
                },
            ],
        }
        result = build_spreadsheet(plan, prompt="Check rooms")
        workbook = load_workbook(BytesIO(result["content"]))

        self.assertEqual(workbook.sheetnames, ["Room 1", "Room 1 (2)"])
        sheet = workbook["Room 1"]
        self.assertEqual(sheet["A4"].value, "I6")
        self.assertEqual(sheet["B4"].value, "café\nlate")


if __name__ == "__main__":
    unittest.main()

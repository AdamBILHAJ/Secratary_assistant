"""Deterministic PowerPoint (.pptx) and Excel (.xlsx) builders.

Gemini supplies a validated JSON layout plan; this module owns every binary
rendering decision. Files are assembled in memory (no temporary files to leak)
and can be reopened with ``python-pptx`` / ``openpyxl`` for verification.
"""

from __future__ import annotations

import io
import re
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from services.gemini_service import (
    normalize_pptx_plan,
    normalize_xlsx_plan,
)

PPTX_MEDIA_TYPE = (
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
)
XLSX_MEDIA_TYPE = (
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)

PPTX_ACCENT = RGBColor(0x00, 0x66, 0xCC)
PPTX_DARK = RGBColor(0x0F, 0x17, 0x2A)
PPTX_MUTED = RGBColor(0x47, 0x55, 0x69)
PPTX_LIGHT = RGBColor(0xF6, 0xF8, 0xFA)
PPTX_STRIPE = RGBColor(0xE2, 0xE8, 0xF0)
PPTX_WHITE = RGBColor(0xFF, 0xFF, 0xFF)

EXCEL_ACCENT = "0066CC"
EXCEL_DARK = "0F172A"
EXCEL_LIGHT = "F6F8FA"
EXCEL_STRIPE = "E2E8F0"
EXCEL_WHITE = "FFFFFF"

_INTEGER_RE = re.compile(r"^-?\d+$")
_DECIMAL_RE = re.compile(r"^-?\d+\.\d+$")
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


class StructuredDocumentError(RuntimeError):
    """Raised when a validated plan cannot be rendered to a binary file."""


def _clean_cell_text(value: Any, *, limit: int = 1500) -> str:
    if value is None:
        return ""
    text = _CONTROL_CHARS.sub(" ", str(value))
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text).strip()
    return text[:limit]


def _typed_cell(value: Any) -> Any:
    """Keep numeric/bool values typed and neutralize spreadsheet formulas."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value

    text = _clean_cell_text(value)
    stripped = text.strip()
    digits = stripped.lstrip("-")
    numeric = bool(digits) and digits.isdigit()
    leading_zero = len(digits) > 1 and digits.startswith("0")
    if numeric and not leading_zero:
        return int(stripped)
    if _DECIMAL_RE.fullmatch(stripped):
        return float(stripped)
    if stripped[:1] in {"=", "+", "-", "@"}:
        return f"'{text}"
    return text


def _set_text(
    slide: Any,
    text: str,
    *,
    left: float,
    top: float,
    width: float,
    height: float,
    size: float,
    color: RGBColor,
    bold: bool = False,
    align: PP_ALIGN = PP_ALIGN.LEFT,
) -> Any:
    box = slide.shapes.add_textbox(
        Inches(left), Inches(top), Inches(width), Inches(height)
    )
    frame = box.text_frame
    frame.clear()
    frame.word_wrap = True
    frame.margin_left = Inches(0.04)
    frame.margin_right = Inches(0.04)
    frame.margin_top = Inches(0.02)
    frame.margin_bottom = Inches(0.02)
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE

    paragraph = frame.paragraphs[0]
    paragraph.alignment = align
    run = paragraph.add_run()
    run.text = text
    run.font.name = "Aptos"
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    return box


def _slide_background(slide: Any, color: RGBColor) -> None:
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = color


def _add_notes(slide: Any, notes: str | None) -> None:
    if not notes:
        return
    slide.notes_slide.notes_text_frame.text = notes


def _add_title_slide(presentation: Any, plan: Any) -> Any:
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    _slide_background(slide, PPTX_LIGHT)

    bar = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(0.85), Inches(1.65), Inches(0.12), Inches(2.1)
    )
    bar.fill.solid()
    bar.fill.fore_color.rgb = PPTX_ACCENT
    bar.line.fill.background()

    _set_text(
        slide,
        plan.title,
        left=1.2,
        top=1.6,
        width=11.3,
        height=1.6,
        size=34,
        color=PPTX_ACCENT,
        bold=True,
    )
    if plan.subtitle:
        _set_text(
            slide,
            plan.subtitle,
            left=1.2,
            top=3.35,
            width=11.3,
            height=0.9,
            size=19,
            color=PPTX_MUTED,
        )
    return slide


def _add_bullets_slide(presentation: Any, slide_plan: Any) -> Any:
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    _slide_background(slide, PPTX_LIGHT)
    _set_text(
        slide,
        slide_plan.title or "Overview",
        left=0.8,
        top=0.65,
        width=11.8,
        height=0.8,
        size=28,
        color=PPTX_ACCENT,
        bold=True,
    )
    if slide_plan.subtitle:
        _set_text(
            slide,
            slide_plan.subtitle,
            left=0.8,
            top=1.45,
            width=11.8,
            height=0.5,
            size=16,
            color=PPTX_MUTED,
        )

    box = slide.shapes.add_textbox(
        Inches(0.9), Inches(2.05), Inches(11.5), Inches(4.6)
    )
    frame = box.text_frame
    frame.clear()
    frame.word_wrap = True
    frame.margin_left = Inches(0.05)
    frame.margin_right = Inches(0.05)
    for index, bullet in enumerate(slide_plan.bullets or ["—"]):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        run = paragraph.add_run()
        run.text = f"• {bullet}"
        run.font.name = "Aptos"
        run.font.size = Pt(18)
        run.font.color.rgb = PPTX_DARK
        paragraph.space_after = Pt(10)
    _add_notes(slide, slide_plan.notes)
    return slide


def _add_table_slide(presentation: Any, slide_plan: Any) -> Any:
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    _slide_background(slide, PPTX_LIGHT)
    _set_text(
        slide,
        slide_plan.title or "Table",
        left=0.8,
        top=0.6,
        width=11.8,
        height=0.7,
        size=26,
        color=PPTX_ACCENT,
        bold=True,
    )

    headers = [str(value) for value in slide_plan.headers]
    rows = [[str(value) for value in row] for row in slide_plan.rows]
    if not headers:
        headers = ["Value"]
    columns = max(len(headers), max((len(row) for row in rows), default=0))
    if columns == 0:
        _set_text(
            slide,
            "No table data supplied.",
            left=0.9,
            top=2.0,
            width=11.5,
            height=0.8,
            size=18,
            color=PPTX_MUTED,
        )
        _add_notes(slide, slide_plan.notes)
        return slide

    shape = slide.shapes.add_table(
        len(rows) + 1,
        columns,
        Inches(0.7),
        Inches(1.6),
        Inches(11.9),
        Inches(5.0),
    )
    table = shape.table
    column_width = int(shape.width / columns)
    for column in table.columns:
        column.width = column_width
    table.rows[0].height = Inches(0.45)
    for row in list(table.rows)[1:]:
        row.height = Inches(0.34)

    grid = [headers, *rows]
    for row_index, row_values in enumerate(grid):
        for column_index in range(columns):
            value = row_values[column_index] if column_index < len(row_values) else ""
            cell = table.cell(row_index, column_index)
            cell.fill.solid()
            cell.fill.fore_color.rgb = (
                PPTX_ACCENT
                if row_index == 0
                else (PPTX_STRIPE if row_index % 2 == 0 else PPTX_WHITE)
            )
            cell.margin_left = Inches(0.06)
            cell.margin_right = Inches(0.06)
            cell.margin_top = Inches(0.03)
            cell.margin_bottom = Inches(0.03)
            frame = cell.text_frame
            frame.clear()
            frame.word_wrap = True
            paragraph = frame.paragraphs[0]
            run = paragraph.add_run()
            run.text = value
            run.font.name = "Aptos"
            run.font.size = Pt(11 if row_index == 0 else 10.5)
            run.font.bold = row_index == 0
            run.font.color.rgb = PPTX_WHITE if row_index == 0 else PPTX_DARK
    _add_notes(slide, slide_plan.notes)
    return slide


def _add_section_slide(presentation: Any, slide_plan: Any) -> Any:
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    _slide_background(slide, PPTX_ACCENT)
    _set_text(
        slide,
        slide_plan.title or "Section",
        left=1.0,
        top=2.7,
        width=11.3,
        height=1.4,
        size=38,
        color=PPTX_WHITE,
        bold=True,
        align=PP_ALIGN.CENTER,
    )
    if slide_plan.subtitle:
        _set_text(
            slide,
            slide_plan.subtitle,
            left=1.0,
            top=4.2,
            width=11.3,
            height=0.8,
            size=18,
            color=PPTX_LIGHT,
            align=PP_ALIGN.CENTER,
        )
    _add_notes(slide, slide_plan.notes)
    return slide


def build_presentation(
    plan: Any,
    *,
    prompt: str,
    target_class: str | None = None,
    schedules: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Render a validated PowerPoint plan into in-memory ``.pptx`` bytes."""
    validated, warnings = normalize_pptx_plan(
        plan,
        prompt=prompt,
        target_class=target_class,
        schedules=schedules,
    )
    try:
        presentation = Presentation()
        presentation.slide_width = Inches(13.333)
        presentation.slide_height = Inches(7.5)

        for index, slide_plan in enumerate(validated.slides):
            if index == 0 and slide_plan.type == "title":
                _add_title_slide(presentation, slide_plan)
            elif slide_plan.type == "bullets":
                _add_bullets_slide(presentation, slide_plan)
            elif slide_plan.type == "table":
                _add_table_slide(presentation, slide_plan)
            elif slide_plan.type == "section":
                _add_section_slide(presentation, slide_plan)
            else:
                _add_title_slide(presentation, slide_plan)

        buffer = io.BytesIO()
        presentation.save(buffer)
        return {
            "content": buffer.getvalue(),
            "title": validated.title,
            "summary": validated.summary,
            "slides": len(validated.slides),
            "warnings": warnings,
        }
    except StructuredDocumentError:
        raise
    except Exception as exc:
        raise StructuredDocumentError(f"PowerPoint rendering failed: {exc}") from exc


def _style_header(cell: Any) -> None:
    cell.fill = PatternFill("solid", fgColor=EXCEL_ACCENT)
    cell.font = Font(name="Aptos", size=11, bold=True, color=EXCEL_WHITE)
    cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    cell.border = Border(bottom=Side(style="thin", color=EXCEL_ACCENT))


def _write_row(sheet: Any, row_index: int, values: list[Any], *, fill: str) -> None:
    for column_index, value in enumerate(values, start=1):
        cell = sheet.cell(row=row_index, column=column_index, value=value)
        cell.font = Font(name="Aptos", size=10.5, color=EXCEL_DARK)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        cell.fill = PatternFill("solid", fgColor=fill)


def _display_length(value: Any) -> int:
    return len(_clean_cell_text(value))


def build_spreadsheet(
    plan: Any,
    *,
    prompt: str,
    target_class: str | None = None,
    schedules: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Render a validated Excel plan into in-memory ``.xlsx`` bytes."""
    validated, warnings = normalize_xlsx_plan(
        plan,
        prompt=prompt,
        target_class=target_class,
        schedules=schedules,
    )
    try:
        workbook = Workbook()
        workbook.remove(workbook.active)
        workbook.properties.title = validated.title
        workbook.properties.subject = validated.summary
        workbook.properties.creator = "SHIFT"

        total_rows = 0
        for sheet_plan in validated.sheets:
            sheet = workbook.create_sheet(sheet_plan.name)
            sheet.sheet_view.showGridLines = False

            headers = [str(value) for value in sheet_plan.headers] or ["Value"]
            rows = [
                [_typed_cell(value) for value in row]
                for row in sheet_plan.rows
            ]
            summary = (
                [_typed_cell(value) for value in sheet_plan.summary_row]
                if sheet_plan.summary_row
                else None
            )
            if summary is not None:
                summary = (summary + [""] * len(headers))[: len(headers)]
            rows = [(row + [""] * len(headers))[: len(headers)] for row in rows]

            column_count = len(headers)
            if column_count > 1:
                sheet.merge_cells(
                    start_row=1,
                    start_column=1,
                    end_row=1,
                    end_column=column_count,
                )
            title_cell = sheet.cell(row=1, column=1, value=validated.title)
            title_cell.font = Font(name="Aptos", size=16, bold=True, color=EXCEL_ACCENT)
            title_cell.alignment = Alignment(vertical="center")
            sheet.row_dimensions[1].height = 28

            header_row = 3
            for column_index, header in enumerate(headers, start=1):
                cell = sheet.cell(row=header_row, column=column_index, value=header)
                _style_header(cell)
            sheet.row_dimensions[header_row].height = 24

            for offset, row_values in enumerate(rows):
                row_index = header_row + 1 + offset
                _write_row(
                    sheet,
                    row_index,
                    row_values,
                    fill=EXCEL_STRIPE if offset % 2 else EXCEL_WHITE,
                )

            last_row = header_row + len(rows)
            if summary is not None:
                summary_row = last_row + 1
                _write_row(sheet, summary_row, summary, fill=EXCEL_LIGHT)
                for column_index in range(1, column_count + 1):
                    cell = sheet.cell(row=summary_row, column=column_index)
                    cell.font = Font(
                        name="Aptos", size=10.5, bold=True, color=EXCEL_ACCENT
                    )
                last_row = summary_row

            sheet.freeze_panes = "A4" if sheet_plan.freeze_header else None
            if sheet_plan.autofilter and rows:
                sheet.auto_filter.ref = (
                    f"A{header_row}:"
                    f"{get_column_letter(column_count)}{header_row + len(rows)}"
                )

            for column_index, header in enumerate(headers, start=1):
                samples = [header]
                samples.extend(row[column_index - 1] for row in rows)
                if summary is not None:
                    samples.append(summary[column_index - 1])
                width = max(_display_length(sample) for sample in samples) + 3
                sheet.column_dimensions[get_column_letter(column_index)].width = min(
                    max(width, 12), 52
                )
            total_rows += len(rows)

        if len(workbook.worksheets) == 0:
            workbook.create_sheet("Workbook")
        workbook.active = 0

        buffer = io.BytesIO()
        workbook.save(buffer)
        return {
            "content": buffer.getvalue(),
            "title": validated.title,
            "summary": validated.summary,
            "sheets": len(validated.sheets),
            "rows": total_rows,
            "warnings": warnings,
        }
    except StructuredDocumentError:
        raise
    except Exception as exc:
        raise StructuredDocumentError(f"Excel rendering failed: {exc}") from exc

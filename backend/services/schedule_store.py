"""MongoDB persistence for parsed timetable entries."""

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
import time
import unicodedata
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pymongo import ReplaceOne
from pymongo.errors import PyMongoError

from database import get_collection
from services.classroom_availability import DEFAULT_WEEK_START

logger = logging.getLogger(__name__)

SCHEDULES_COLLECTION = "schedules"

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent

# Vercel only guarantees a writable ``/tmp`` directory. The schedule cache is
# intentionally ephemeral: every cold start (or a stale/failed cache) rebuilds
# it from MongoDB, which remains the durable source of truth.
TEMP_ROOT = Path("/tmp") if Path("/tmp").is_dir() else Path(tempfile.gettempdir())
DEFAULT_CACHE_DIR = TEMP_ROOT / "shift"
SNAPSHOT_PATH_ENV = "SCHEDULE_SNAPSHOT_PATH"
SNAPSHOT_TTL_ENV = "SCHEDULE_SNAPSHOT_TTL_SECONDS"
DEFAULT_SNAPSHOT_PATH = DEFAULT_CACHE_DIR / "schedule_snapshot.json"
DEFAULT_SNAPSHOT_TTL_SECONDS = 300.0
SNAPSHOT_SCHEMA_VERSION = 1
SYNC_VERSION = 1

# Optional JSON object of extra aliases, e.g.
# ``{"bd": ["BD", "Base de Données"], "l2 rsi": ["L2-RSI", "L2 RSI 2"]}``.
SCHEDULE_ALIASES_ENV = "SCHEDULE_ALIASES_JSON"
SCHEDULE_VOCAB_TTL_ENV = "SCHEDULE_VOCAB_TTL_SECONDS"

# Each group is an allowlist: only these stored fields may be queried for the
# corresponding router filter. Nothing outside this list reaches MongoDB.
CLASS_FIELDS = (
    "class_name",
    "class",
    "level",
    "group",
    "group_name",
    "track",
    "specialty",
    "section",
)
SUBJECT_FIELDS = (
    "subject",
    "module",
    "module_name",
    "title",
    "course",
    "course_name",
    "ue",
    "matiere",
)
TEACHER_FIELDS = ("teacher", "professor", "instructor", "enseignant")
ROOM_FIELDS = ("room", "salle", "classroom")
DAY_FIELDS = ("day", "jour")
WEEK_FIELDS = ("week", "group", "badge")

VOCABULARY_FIELDS: dict[str, tuple[str, ...]] = {
    "class_name": ("class_name",),
    "subject": SUBJECT_FIELDS,
    "teacher": TEACHER_FIELDS,
    "room": ROOM_FIELDS,
    "week": ("week", "badge"),
}

_DATABASE_VARIANTS: tuple[str, ...] = (
    "BD",
    "BDD",
    "DB",
    "SGBD",
    "Base de Données",
    "Bases de Données",
    "Base de Donnee",
    "Database",
)
_RSI_VARIANTS: tuple[str, ...] = (
    "RSI",
    "L2 RSI",
    "L2 RSI 2",
    "L2-RSI",
    "L2-RSI-2",
    "L2RSI",
    "L2RSI2",
)

_BASE_ALIASES: dict[str, tuple[str, ...]] = {
    "bd": _DATABASE_VARIANTS,
    "bdd": _DATABASE_VARIANTS,
    "db": _DATABASE_VARIANTS,
    "sgbd": _DATABASE_VARIANTS,
    "base de donnees": _DATABASE_VARIANTS,
    "base de donnee": _DATABASE_VARIANTS,
    "bases de donnees": _DATABASE_VARIANTS,
    "database": _DATABASE_VARIANTS,
    "rsi": _RSI_VARIANTS,
    "rsi 2": _RSI_VARIANTS,
    "l2 rsi": _RSI_VARIANTS,
    "l2 rsi 2": _RSI_VARIANTS,
    "l2rsi": _RSI_VARIANTS,
    "l2rsi2": _RSI_VARIANTS,
    "l2-rsi": _RSI_VARIANTS,
    "l2-rsi-2": _RSI_VARIANTS,
    "l2_rsi": _RSI_VARIANTS,
    "l2_rsi_2": _RSI_VARIANTS,
}

_SEPARATOR_RE = re.compile(r"[\s\-_/\\.]+")
_ACCENT_EQUIVALENTS = {
    "a": "aàáâäãå",
    "c": "cç",
    "e": "eèéêë",
    "i": "iìíîï",
    "n": "nñ",
    "o": "oòóôöõ",
    "u": "uùúûü",
    "y": "yÿ",
}

_vocabulary_cache: dict[str, Any] = {"value": None, "expires_at": 0.0}


def normalize_compare(value: Any) -> str:
    """Lowercase, strip accents and unify separators for tolerant comparison."""
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(char for char in text if not unicodedata.combining(char)).lower()
    return re.sub(r"\s+", " ", _SEPARATOR_RE.sub(" ", text)).strip()


def alias_dictionary() -> dict[str, tuple[str, ...]]:
    """Return built-in aliases merged with optional JSON configuration."""
    aliases: dict[str, tuple[str, ...]] = {}
    for key, values in _BASE_ALIASES.items():
        normalized_key = normalize_compare(key)
        aliases[normalized_key] = tuple(
            dict.fromkeys([*aliases.get(normalized_key, ()), *values])
        )
    raw = os.getenv(SCHEDULE_ALIASES_ENV, "").strip()
    if not raw:
        return aliases
    try:
        configured = json.loads(raw)
    except json.JSONDecodeError as exc:
        logger.warning("Ignoring invalid %s: %s", SCHEDULE_ALIASES_ENV, exc)
        return aliases
    if not isinstance(configured, dict):
        logger.warning("%s must be a JSON object", SCHEDULE_ALIASES_ENV)
        return aliases

    for key, values in configured.items():
        if isinstance(values, str):
            extra = (values,)
        elif isinstance(values, (list, tuple)):
            extra = tuple(str(value) for value in values)
        else:
            continue
        normalized_key = normalize_compare(key)
        if normalized_key:
            aliases[normalized_key] = tuple(
                dict.fromkeys([*aliases.get(normalized_key, ()), *extra])
            )
    return aliases


def expand_aliases(value: Any) -> list[str]:
    """Return the normalized value plus any alias/token expansions."""
    normalized = normalize_compare(value)
    if not normalized:
        return []
    aliases = alias_dictionary()
    variants = [normalized]
    variants.extend(
        normalize_compare(alias) for alias in aliases.get(normalized, ())
    )

    tokens = normalized.split()
    for index, token in enumerate(tokens):
        for alias in aliases.get(token, ()):
            expanded = tokens[:index] + normalize_compare(alias).split() + tokens[index + 1 :]
            variants.append(" ".join(expanded))
    return list(dict.fromkeys(variant for variant in variants if variant))


def _letter_pattern(char: str) -> str:
    alternatives = _ACCENT_EQUIVALENTS.get(char.lower(), char.lower())
    return f"[{re.escape(alternatives)}]"


def normalized_value_regex(value: Any, *, anchored: bool = False) -> str:
    """Build an accent/separator tolerant regex for a router filter value.

    ``anchored`` patterns match from the beginning of the stored field (prefix
    matching), which keeps class/room filters precise. Unanchored patterns get
    a leading word boundary so short aliases such as ``bd`` do not match inside
    unrelated words (for example ``abdel``), while still allowing a partial
    subject/title suffix.
    """
    variants = expand_aliases(value)
    if not variants:
        return re.escape(normalize_compare(value))

    separator = r"[\s\-_/]+"
    patterns: list[str] = []
    for variant in variants:
        tokens = variant.split()
        if not tokens:
            continue
        body = separator.join(
            "".join(
                _letter_pattern(char) if char.isalpha() else re.escape(char)
                for char in token
            )
            for token in tokens
        )
        if anchored:
            patterns.append(rf"^{body}(?:$|{separator})")
        else:
            patterns.append(rf"(?<![a-z0-9]){body}")
    return "(?:" + "|".join(patterns or [re.escape(variants[0])]) + ")"


def _multi_field_filter(fields: tuple[str, ...], value: Any, *, anchored: bool) -> dict[str, Any]:
    pattern = normalized_value_regex(value, anchored=anchored)
    return {
        "$or": [
            {field: {"$regex": pattern, "$options": "i"}}
            for field in fields
            if field
        ]
    }


# Tokens that carry little matching signal in class/subject names. Keeping
# them out of the relaxed token lookup avoids matching every document.
_TOKEN_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "de",
        "des",
        "du",
        "en",
        "et",
        "for",
        "in",
        "la",
        "le",
        "les",
        "of",
        "on",
        "pour",
        "the",
        "un",
        "une",
    }
)


def significant_tokens(value: Any) -> list[str]:
    """Return normalized, meaningful tokens for a relaxed lookup."""
    tokens = [
        token
        for token in normalize_compare(value).split()
        if token and token not in _TOKEN_STOPWORDS
    ]
    alpha_tokens = [token for token in tokens if any(char.isalpha() for char in token)]
    # A trailing group number ("L2 RSI 2") is useful but should not block a
    # match against a stored "L2-RSI" when other meaningful tokens exist.
    if len(alpha_tokens) >= 2:
        tokens = [token for token in tokens if not token.isdigit()]
    return tokens


def _token_field_filter(
    fields: tuple[str, ...], value: Any, *, require_all: bool = True
) -> dict[str, Any] | None:
    """Match each meaningful token separately across allowlisted fields."""
    tokens = significant_tokens(value)
    if not tokens:
        return None

    clauses: list[dict[str, Any]] = []
    for token in tokens:
        variants = expand_aliases(token) or [token]
        pattern = "(?:" + "|".join(
            normalized_value_regex(variant, anchored=False) for variant in variants
        ) + ")"
        clauses.append(
            {
                "$or": [
                    {field: {"$regex": pattern, "$options": "i"}}
                    for field in fields
                    if field
                ]
            }
        )

    if require_all:
        return {"$and": clauses}
    return {"$or": clauses}


def _combine_conditions(conditions: list[dict[str, Any]]) -> dict[str, Any]:
    conditions = [condition for condition in conditions if condition]
    if not conditions:
        return {}
    if len(conditions) == 1:
        return conditions[0]
    return {"$and": conditions}


def _context_conditions(
    *,
    day: str | None = None,
    slots: list[str] | None = None,
    week: str | None = None,
    room: str | None = None,
    teacher: str | None = None,
) -> list[dict[str, Any]]:
    conditions: list[dict[str, Any]] = []
    if day:
        conditions.append(_multi_field_filter(DAY_FIELDS, day, anchored=True))
    if slots:
        conditions.append(
            {"slots": {"$in": [str(slot) for slot in slots if str(slot).strip()]}}
        )
    if week:
        conditions.append(
            {"$or": [{"week": week}, {"week": None}, {"week": {"$exists": False}}]}
        )
    if room:
        conditions.append(_multi_field_filter(ROOM_FIELDS, room, anchored=True))
    if teacher:
        conditions.append(_multi_field_filter(TEACHER_FIELDS, teacher, anchored=False))
    return conditions


def _build_schedule_query(
    *,
    day: str | None = None,
    slots: list[str] | None = None,
    week: str | None = None,
    room: str | None = None,
    class_name: str | None = None,
    teacher: str | None = None,
    subject: str | None = None,
) -> dict[str, Any]:
    """Build a read-only query using only allowlisted schedule fields."""
    conditions = _context_conditions(
        day=day, slots=slots, week=week, room=room, teacher=teacher
    )
    if class_name:
        conditions.append(_multi_field_filter(CLASS_FIELDS, class_name, anchored=True))
    if subject:
        conditions.append(_multi_field_filter(SUBJECT_FIELDS, subject, anchored=False))
    return _combine_conditions(conditions)


class ScheduleStoreError(RuntimeError):
    """Raised when schedules cannot be stored or queried."""


def flatten_entries(parsed: dict[str, Any]) -> list[dict[str, Any]]:
    """Flatten ``classes[].entries[]`` into one list of course entries."""
    entries: list[dict[str, Any]] = []
    for class_schedule in parsed.get("classes", []):
        entries.extend(class_schedule.get("entries", []))
    return entries


# ---------------------------------------------------------------------------
# Local JSON snapshot cache
# ---------------------------------------------------------------------------


def snapshot_path() -> Path:
    """Return the configured snapshot path, never a repository-relative one.

    ``SCHEDULE_SNAPSHOT_PATH`` may override the location explicitly. Relative
    overrides are anchored under ``/tmp`` so an accidental deploy configuration
    can never make the application write inside the read-only bundle.
    """
    configured = os.getenv(SNAPSHOT_PATH_ENV, "").strip()
    if not configured:
        return DEFAULT_SNAPSHOT_PATH
    path = Path(configured).expanduser()
    return path if path.is_absolute() else TEMP_ROOT / path


def snapshot_ttl_seconds() -> float:
    """Return the snapshot freshness window (0 disables time-based refresh)."""
    raw = os.getenv(SNAPSHOT_TTL_ENV, "").strip()
    if not raw:
        return DEFAULT_SNAPSHOT_TTL_SECONDS
    try:
        return max(float(raw), 0.0)
    except (TypeError, ValueError):
        logger.warning("Invalid %s; using %.0fs", SNAPSHOT_TTL_ENV, DEFAULT_SNAPSHOT_TTL_SECONDS)
        return DEFAULT_SNAPSHOT_TTL_SECONDS


def snapshot_is_stale(path: Path | None = None) -> bool:
    """Return whether the cache file is older than the configured TTL."""
    ttl = snapshot_ttl_seconds()
    if ttl <= 0:
        return False
    target = path or snapshot_path()
    try:
        age = max(time.time() - target.stat().st_mtime, 0.0)
    except OSError:
        return False
    return age > ttl


def _normalize_session(document: dict[str, Any]) -> dict[str, Any]:
    return {
        key: value
        for key, value in document.items()
        if key not in {"_id", "imported_at"}
    }


def _distinct_catalog(sessions: list[dict[str, Any]]) -> dict[str, list[str]]:
    catalog: dict[str, list[str]] = {}
    for key, fields in VOCABULARY_FIELDS.items():
        values = {
            str(session[field]).strip()
            for session in sessions
            for field in fields
            if session.get(field) is not None and str(session[field]).strip()
        }
        catalog[key] = sorted(values, key=normalize_compare)
    return catalog


def build_snapshot(
    sessions: list[dict[str, Any]],
    *,
    synced_at: str | None = None,
    source_file: str | None = None,
    week_start: str | None = None,
) -> dict[str, Any]:
    """Build a normalized, self-contained snapshot document."""
    normalized = [_normalize_session(dict(session)) for session in sessions]
    rooms = {
        str(session["room"]).strip()
        for session in normalized
        if session.get("room") and str(session["room"]).strip()
    }
    classes = {
        str(session["class_name"]).strip()
        for session in normalized
        if session.get("class_name") and str(session["class_name"]).strip()
    }
    return {
        "schema_version": SNAPSHOT_SCHEMA_VERSION,
        "sync_version": SYNC_VERSION,
        "synced_at": synced_at or datetime.now(UTC).isoformat(),
        "generated_at": datetime.now(UTC).isoformat(),
        "source_file": source_file,
        "week_start": week_start or DEFAULT_WEEK_START,
        "counts": {
            "classes": len(classes),
            "rooms": len(rooms),
            "sessions": len(normalized),
        },
        "catalog": _distinct_catalog(normalized),
        "sessions": normalized,
    }


def write_snapshot(snapshot: dict[str, Any]) -> Path:
    """Atomically write the snapshot so readers never see a partial file."""
    path = snapshot_path()
    path.parent.mkdir(parents=True, exist_ok=True)

    descriptor, raw_temp = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
    )
    temporary = Path(raw_temp)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(snapshot, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except (OSError, TypeError, ValueError) as exc:
        temporary.unlink(missing_ok=True)
        raise ScheduleStoreError(f"Schedule snapshot write failed: {exc}") from exc

    global _vocabulary_cache
    _vocabulary_cache = {"value": None, "expires_at": 0.0}
    return path


def _valid_snapshot(snapshot: Any) -> bool:
    return (
        isinstance(snapshot, dict)
        and snapshot.get("schema_version") == SNAPSHOT_SCHEMA_VERSION
        and isinstance(snapshot.get("sessions"), list)
        and isinstance(snapshot.get("catalog"), dict)
        and isinstance(snapshot.get("counts"), dict)
        and isinstance(snapshot.get("synced_at"), str)
    )


def read_snapshot(*, allow_stale: bool = False) -> dict[str, Any] | None:
    """Return the local snapshot, or ``None`` if missing/invalid/stale.

    Callers use the default (``allow_stale=False``) so reads and schedule
    queries transparently fall back to :func:`refresh_snapshot_from_mongo`,
    which also repopulates ``/tmp/shift/schedule_snapshot.json``. Status
    endpoints can pass ``allow_stale=True`` to report the cache age separately.
    """
    path = snapshot_path()
    if not allow_stale and snapshot_is_stale(path):
        logger.info("Schedule snapshot at %s is stale; rebuilding from MongoDB", path)
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return payload if _valid_snapshot(payload) else None


async def _mongo_sessions() -> list[dict[str, Any]]:
    try:
        cursor = get_collection(SCHEDULES_COLLECTION).find(
            {}, {"_id": 0, "imported_at": 0}
        )
        documents = await cursor.to_list(length=None)
    except (PyMongoError, RuntimeError) as exc:
        raise ScheduleStoreError(f"MongoDB schedule read failed: {exc}") from exc
    return [_normalize_session(dict(document)) for document in documents]


async def _mongo_week_start() -> str | None:
    try:
        cursor = (
            get_collection(SCHEDULES_COLLECTION)
            .find(
                {"week_start": {"$ne": None}},
                {"_id": 0, "week_start": 1, "imported_at": 1},
            )
            .sort("imported_at", -1)
            .limit(1)
        )
        documents = await cursor.to_list(length=1)
    except (PyMongoError, RuntimeError) as exc:
        raise ScheduleStoreError(f"MongoDB week-start lookup failed: {exc}") from exc
    if not documents:
        return None
    value = documents[0].get("week_start")
    return str(value) if value else None


async def _mongo_latest_sync_metadata() -> dict[str, Any] | None:
    try:
        cursor = (
            get_collection(SCHEDULES_COLLECTION)
            .find(
                {"imported_at": {"$exists": True}},
                {"_id": 0, "imported_at": 1, "source_file": 1},
            )
            .sort("imported_at", -1)
            .limit(1)
        )
        documents = await cursor.to_list(length=1)
    except (PyMongoError, RuntimeError) as exc:
        raise ScheduleStoreError(f"MongoDB sync metadata lookup failed: {exc}") from exc
    if not documents:
        return None

    imported_at = documents[0].get("imported_at")
    if isinstance(imported_at, datetime):
        synced_at = imported_at.isoformat()
    else:
        synced_at = str(imported_at) if imported_at else None
    return {
        "last_synced_at": synced_at,
        "source_file": documents[0].get("source_file"),
    }


async def refresh_snapshot_from_mongo() -> dict[str, Any]:
    """Rebuild the local snapshot from MongoDB and return it."""
    sessions = await _mongo_sessions()
    metadata = await _mongo_latest_sync_metadata()
    week_start = await _mongo_week_start()
    snapshot = build_snapshot(
        sessions,
        synced_at=(metadata or {}).get("last_synced_at"),
        source_file=(metadata or {}).get("source_file"),
        week_start=week_start,
    )
    write_snapshot(snapshot)
    return snapshot


async def snapshot_sessions(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    """Read sessions from the snapshot, rebuilding from MongoDB when needed."""
    snapshot = read_snapshot()
    if snapshot and not force_refresh:
        return [dict(session) for session in snapshot["sessions"]]
    refreshed = await refresh_snapshot_from_mongo()
    return [dict(session) for session in refreshed["sessions"]]


def _matches_document(document: dict[str, Any], query: dict[str, Any]) -> bool:
    """Evaluate the allowlisted MongoDB query subset against a snapshot row."""
    for operator in ("$and", "$or"):
        if operator in query:
            branches = query[operator] or []
            results = [_matches_document(document, branch) for branch in branches]
            if operator == "$and":
                if not all(results):
                    return False
            elif not any(results):
                return False

    for field, condition in query.items():
        if field in {"$and", "$or"}:
            continue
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


async def _ensure_indexes(collection) -> None:
    try:
        await collection.create_index("entry_key", unique=True)
        await collection.create_index([("day", 1), ("slots", 1), ("week", 1)])
        await collection.create_index("room")
        await collection.create_index([("class_name", 1), ("day", 1)])
    except (PyMongoError, RuntimeError) as exc:
        # Duplicate legacy documents must not block an otherwise valid sync.
        logger.warning("Could not create schedules indexes: %s", exc)


async def upsert_schedules(
    parsed: dict[str, Any], *, replace_existing: bool = False
) -> dict[str, Any]:
    """Upsert parsed entries into MongoDB and refresh the local snapshot."""
    entries = flatten_entries(parsed)
    if not entries:
        raise ScheduleStoreError("the parsed timetable contains no entries")

    source_file = parsed.get("source_file", "timetable.pdf")
    imported_at = datetime.now(UTC)
    synced_at = imported_at.isoformat()

    try:
        collection = get_collection(SCHEDULES_COLLECTION)
        await _ensure_indexes(collection)

        deleted_count = 0
        if replace_existing:
            deleted = await collection.delete_many({})
            deleted_count = int(deleted.deleted_count)

        operations = [
            ReplaceOne(
                {"entry_key": entry["entry_key"]},
                {**entry, "imported_at": imported_at},
                upsert=True,
            )
            for entry in entries
        ]
        result = await collection.bulk_write(operations, ordered=False)

        if not replace_existing:
            keys = [entry["entry_key"] for entry in entries]
            deleted = await collection.delete_many(
                {"source_file": source_file, "entry_key": {"$nin": keys}}
            )
            deleted_count = int(deleted.deleted_count)
    except (PyMongoError, RuntimeError) as exc:
        raise ScheduleStoreError(f"MongoDB schedules upsert failed: {exc}") from exc

    snapshot = build_snapshot(
        entries,
        synced_at=synced_at,
        source_file=source_file,
        week_start=parsed.get("week_start") or DEFAULT_WEEK_START,
    )
    snapshot_file = write_snapshot(snapshot)

    return {
        "collection": SCHEDULES_COLLECTION,
        "source_file": source_file,
        "entry_count": len(entries),
        "matched": result.matched_count,
        "modified": result.modified_count,
        "upserted": result.upserted_count,
        "deleted": deleted_count,
        "synced_at": synced_at,
        "snapshot_path": str(snapshot_file),
        "snapshot_synced_at": snapshot["synced_at"],
    }


async def count_schedules() -> int:
    """Return the number of course entries in the local snapshot."""
    return len(await snapshot_sessions())


async def fetch_occupancies(
    day: str, slots: list[str], active_week: str | None = None
) -> list[dict[str, Any]]:
    """Return entries whose time slots overlap the requested slots.

    When ``active_week`` is supplied, entries limited to the other alternating
    week are excluded. Entries without a week (full-class sessions) always
    count as occupied.
    """
    if not slots:
        return []

    query: dict[str, Any] = {"day": day, "slots": {"$in": slots}}
    if active_week:
        query["$or"] = [
            {"week": active_week},
            {"week": None},
            {"week": {"$exists": False}},
        ]

    documents = await _find_schedule_documents(query, 2000)

    documents.sort(
        key=lambda item: (
            str(item.get("room") or ""),
            str(item.get("time_slot") or ""),
            str(item.get("class_name") or ""),
        )
    )
    return documents


async def fetch_class_schedules(
    class_name: str, limit: int = 500
) -> list[dict[str, Any]]:
    """Return stored schedule entries for one class, sorted for documents.

    The query is read-only and matches the class name case-insensitively, so a
    document can be enriched without mutating any stored schedule data.
    """
    normalized = (class_name or "").strip()
    if not normalized:
        return []

    query = {
        "class_name": {
            "$regex": f"^{re.escape(normalized)}$",
            "$options": "i",
        }
    }
    documents = await _find_schedule_documents(query, limit)

    documents.sort(
        key=lambda item: (
            str(item.get("day") or ""),
            str(item.get("start_time") or item.get("time_slot") or ""),
            str(item.get("subject") or ""),
        )
    )
    return documents


async def _find_schedule_documents(
    query: dict[str, Any], limit: int
) -> list[dict[str, Any]]:
    """Run an allowlisted query against the local JSON snapshot."""
    sessions = await snapshot_sessions()
    matches = [
        dict(session)
        for session in sessions
        if _matches_document(session, query)
    ]
    return matches[:limit]


async def _relaxed_schedule_lookup(
    *,
    day: str | None,
    slots: list[str] | None,
    week: str | None,
    room: str | None,
    class_name: str | None,
    teacher: str | None,
    subject: str | None,
    limit: int,
) -> dict[str, Any]:
    """Try subject/class filters separately when their combination is empty.

    This is deliberately conservative: non-text context filters (day, slots,
    week, room, teacher) are always preserved, and only the text filters that
    caused the empty result are relaxed.
    """
    base = _context_conditions(
        day=day, slots=slots, week=week, room=room, teacher=teacher
    )
    attempts: list[tuple[list[str], dict[str, Any]]] = []

    if class_name and subject:
        attempts.append(
            (
                ["subject"],
                _combine_conditions(
                    [
                        *base,
                        _multi_field_filter(SUBJECT_FIELDS, subject, anchored=False),
                    ]
                ),
            )
        )
        attempts.append(
            (
                ["class_name"],
                _combine_conditions(
                    [
                        *base,
                        _multi_field_filter(CLASS_FIELDS, class_name, anchored=True),
                    ]
                ),
            )
        )

    if class_name:
        token_filter = _token_field_filter(CLASS_FIELDS, class_name)
        if token_filter:
            attempts.append(
                (["class_name tokens"], _combine_conditions([*base, token_filter]))
            )

    if subject:
        token_filter = _token_field_filter(SUBJECT_FIELDS, subject)
        if token_filter:
            attempts.append(
                (["subject tokens"], _combine_conditions([*base, token_filter]))
            )

    for relaxed_fields, query in attempts:
        documents = await _find_schedule_documents(query, limit)
        if documents:
            reason = (
                "matched "
                + " and ".join(relaxed_fields)
                + " separately after the combined filters returned no rows"
            )
            return {
                "entries": documents,
                "relaxed_fields": relaxed_fields,
                "relaxed_reason": reason,
            }

    return {"entries": [], "relaxed_fields": [], "relaxed_reason": None}


async def query_schedule_entries(
    *,
    day: str | None = None,
    slots: list[str] | None = None,
    week: str | None = None,
    room: str | None = None,
    class_name: str | None = None,
    teacher: str | None = None,
    subject: str | None = None,
    limit: int = 500,
    return_meta: bool = False,
) -> list[dict[str, Any]] | dict[str, Any]:
    """Run a read-only, allowlisted filter query against stored schedules.

    Only known schedule fields are queryable and every text value is regex
    escaped, so free-form router output cannot inject MongoDB operators.

    When ``class_name`` and/or ``subject`` are supplied and the combined query
    returns no rows, a controlled secondary lookup matches the subject and
    class filters separately. Pass ``return_meta=True`` to receive the entries
    plus a small description of whether broader matching was used.
    """
    query = _build_schedule_query(
        day=day,
        slots=slots,
        week=week,
        room=room,
        class_name=class_name,
        teacher=teacher,
        subject=subject,
    )

    safe_limit = min(max(int(limit or 500), 1), 1000)
    documents = await _find_schedule_documents(query, safe_limit)
    meta: dict[str, Any] = {
        "relaxed": False,
        "relaxed_fields": [],
        "relaxed_reason": None,
        "primary_count": len(documents),
    }

    if not documents and (class_name or subject):
        relaxed = await _relaxed_schedule_lookup(
            day=day,
            slots=slots,
            week=week,
            room=room,
            class_name=class_name,
            teacher=teacher,
            subject=subject,
            limit=safe_limit,
        )
        if relaxed["entries"]:
            documents = relaxed["entries"]
            meta.update(
                {
                    "relaxed": True,
                    "relaxed_fields": relaxed["relaxed_fields"],
                    "relaxed_reason": relaxed["relaxed_reason"],
                }
            )

    documents.sort(
        key=lambda item: (
            str(item.get("day") or ""),
            str(item.get("start_time") or item.get("time_slot") or ""),
            str(item.get("room") or ""),
            str(item.get("subject") or ""),
        )
    )
    if return_meta:
        return {"entries": documents, **meta}
    return documents


async def fetch_schedule_vocabulary(
    *,
    force_refresh: bool = False,
    max_values: int = 40,
) -> dict[str, list[str]]:
    """Return cached distinct classes/subjects/teachers/rooms/badges.

    Vocabulary is used only to make routing more accurate. Failures never
    break schedule queries: an empty summary simply means Gemini and the
    deterministic fallbacks rely on alias expansion instead.
    """
    global _vocabulary_cache

    try:
        ttl = float(os.getenv(SCHEDULE_VOCAB_TTL_ENV, "300"))
    except (TypeError, ValueError):
        ttl = 300.0
    ttl = min(max(ttl, 0.0), 3600.0)

    now = time.monotonic()
    cached = _vocabulary_cache.get("value")
    if (
        not force_refresh
        and isinstance(cached, dict)
        and now < float(_vocabulary_cache.get("expires_at", 0.0))
    ):
        return {key: list(values) for key, values in cached.items()}

    try:
        if force_refresh:
            try:
                await refresh_snapshot_from_mongo()
            except ScheduleStoreError as exc:
                logger.debug("Snapshot refresh failed; using cached catalog: %s", exc)

        snapshot = read_snapshot()
        if not snapshot:
            snapshot = await refresh_snapshot_from_mongo()

        catalog = snapshot["catalog"]
        values_by_key = {
            key: [
                str(value).strip()
                for value in (catalog.get(key) or [])
                if str(value).strip()
            ][:max_values]
            for key in VOCABULARY_FIELDS
        }
    except ScheduleStoreError as exc:
        logger.warning("Could not load schedule vocabulary: %s", exc)
        return {}

    _vocabulary_cache = {"value": values_by_key, "expires_at": now + ttl}
    return {key: list(values) for key, values in values_by_key.items()}


def format_vocabulary_summary(
    vocabulary: dict[str, list[str]] | None, *, max_values: int = 12
) -> str:
    """Render a concise, prompt-safe summary of known schedule values."""
    if not vocabulary:
        return ""
    lines: list[str] = []
    for key in ("class_name", "subject", "teacher", "room", "week"):
        values = [
            str(value).strip()
            for value in (vocabulary.get(key) or [])
            if str(value).strip()
        ]
        if values:
            lines.append(f"- {key}: {', '.join(values[:max_values])}")
    return "\n".join(lines)


async def get_week_start() -> str | None:
    """Return the ISO week start stored with the most recent timetable sync."""
    snapshot = read_snapshot()
    if snapshot and snapshot.get("week_start"):
        return str(snapshot["week_start"])
    if snapshot:
        return None
    return await _mongo_week_start()


async def latest_sync_metadata() -> dict[str, Any] | None:
    """Return timestamps and source file for the most recent timetable import."""
    snapshot = read_snapshot()
    if snapshot:
        return {
            "last_synced_at": snapshot.get("synced_at"),
            "source_file": snapshot.get("source_file"),
        }
    return await _mongo_latest_sync_metadata()


def snapshot_file_status() -> dict[str, Any]:
    """Describe the local JSON cache without touching MongoDB."""
    path = snapshot_path()
    base: dict[str, Any] = {
        "path": str(path),
        "exists": path.is_file(),
        "status": "missing",
        "synced_at": None,
        "sync_version": None,
        "generated_at": None,
        "source_file": None,
        "counts": {"classes": 0, "rooms": 0, "sessions": 0},
    }
    if not path.is_file():
        return base

    snapshot = read_snapshot(allow_stale=True)
    if not snapshot:
        return {**base, "status": "invalid"}

    return {
        **base,
        "status": "stale" if snapshot_is_stale(path) else "ready",
        "synced_at": snapshot.get("synced_at"),
        "sync_version": snapshot.get("sync_version"),
        "generated_at": snapshot.get("generated_at"),
        "source_file": snapshot.get("source_file"),
        "counts": dict(snapshot.get("counts") or base["counts"]),
    }


async def distinct_rooms() -> list[str]:
    """Return every room code present in the schedule snapshot."""
    snapshot = read_snapshot()
    if not snapshot:
        snapshot = await refresh_snapshot_from_mongo()
    values = (snapshot.get("catalog") or {}).get("room") or []
    return sorted(
        {
            str(value).strip()
            for value in values
            if value and str(value).strip().upper() not in {"Q1", "Q2"}
        }
    )


async def distinct_classes() -> list[str]:
    """Return every class label present in the schedule snapshot."""
    snapshot = read_snapshot()
    if not snapshot:
        snapshot = await refresh_snapshot_from_mongo()
    values = (snapshot.get("catalog") or {}).get("class_name") or []
    return sorted({str(value).strip() for value in values if value and str(value).strip()})

# SHIFT — Smart Hub for ISET Facilities & Timetables

SHIFT (**S**mart **H**ub for **ISET** **F**acilities & **T**imetables) is the
full-stack workspace for ISET Radès — IT Department workflows (document
parsing, scheduling, inventory requests), built with a **FastAPI** backend,
**Next.js** frontend, **MongoDB Atlas** database, and **Google Gemini** for AI
features.

## Project layout

```
secratary_app/
├── backend/                       # FastAPI service
│   ├── main.py                    # App entry point, CORS, /api/health
│   ├── database.py                # Async MongoDB Atlas client + ping
│   ├── routes/
│   │   ├── auth.py                # Sign in/sign up + approval links
│   │   ├── admin.py               # Admin-only status and refresh
│   │   ├── schedules.py           # PDF upload sync + snapshot status
│   │   ├── classrooms.py          # Availability + AI recommendation
│   │   ├── blueprints.py          # Durable blueprint list/upload/download/delete
│   │   └── documents.py           # Word/PowerPoint/Excel generation
│   ├── services/
│   │   ├── auth_service.py        # Admin seeding, sessions, Resend approval
│   │   ├── timetable_parser.py    # pdfplumber geometry-based parser
│   │   ├── schedule_store.py      # Schedule upsert + ephemeral JSON cache
│   │   ├── classroom_availability.py
│   │   ├── blueprint_service.py   # MongoDB blueprint bytes + /tmp materialization
│   │   ├── doc_generator.py       # python-docx blueprint editing/building
│   │   ├── structured_builders.py # python-pptx / openpyxl generation
│   │   └── gemini_service.py      # Gemini calls + local fallbacks
│   ├── blueprints/                # Bundled .docx templates + registry
│   ├── requirements.txt
│   ├── .env.example
│   └── .env                       # local only, git-ignored
├── api/index.py                   # Optional standalone ASGI entrypoint
├── vercel.json                    # Vercel Services routing (frontend + backend)
├── frontend/                      # Next.js (App Router, TypeScript, Tailwind)
│   └── .env.local                 # NEXT_PUBLIC_API_URL (omit on Vercel)
└── README.md
```

## Prerequisites

- Python 3.11+ (tested on 3.14)
- Node.js 20+ and npm
- A MongoDB Atlas cluster ([free tier](https://www.mongodb.com/cloud/atlas/register))
- A Gemini API key ([Google AI Studio](https://aistudio.google.com/apikey)) —
  optional; classroom checks fall back to a local summary without it

## 1. Backend setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

### Environment

A local `backend/.env` already exists with empty secrets. Fill in the values
below (the same keys are documented in `backend/.env.example`):

```dotenv
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority&appName=it-department-automation
MONGODB_DB=it_automation
MONGODB_TIMEOUT_MS=5000

# Admin seeding is skipped unless ADMIN_PASSWORD is explicitly non-empty.
ADMIN_USERNAME=volk
ADMIN_PASSWORD=choose-a-strong-password
AUTH_SECRET=replace-with-a-long-random-string
PUBLIC_API_URL=http://localhost:8000
RESEND_API_KEY=re_your_resend_key
# RESEND_FROM_EMAIL=SHIFT — Smart Hub for ISET Facilities & Timetables <onboarding@resend.dev>

GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.8-flash
GEMINI_TIMEOUT_SECONDS=20

# Upload PDFs through POST /api/schedules/sync; no PDF is bundled with the app.
# Optional local path for CLI parsing only.
# TIMETABLE_PDF_PATH=/path/to/timetable.pdf
# Ephemeral MongoDB-to-JSON snapshot used by schedule queries. The default is
# /tmp/shift/schedule_snapshot.json (relative overrides are anchored under /tmp).
# SCHEDULE_SNAPSHOT_PATH=/tmp/shift/schedule_snapshot.json
# Rebuild the snapshot when it is older than this many seconds (0 disables TTL).
SCHEDULE_SNAPSHOT_TTL_SECONDS=300
AUTO_REFRESH_SCHEDULE_SNAPSHOT=false

# Optional: used by the capacity_needed check.
ROOM_CAPACITIES_JSON={"I6": 30, "I5": 40, "C9": 20, "TI1": 25}

CORS_ORIGINS=http://localhost:3000
LOG_LEVEL=INFO
```

**MongoDB Atlas checklist**

1. Create a free cluster and a database user (Database Access).
2. Allow your IP under Network Access (`0.0.0.0/0` only for development).
3. Copy the Python driver connection string from *Connect*.
4. URL-encode special characters in the password (`@` → `%40`, `:` → `%3A`).

**Gemini**

Create a key at <https://aistudio.google.com/apikey> and paste it into
`GEMINI_API_KEY`. Never commit the real `.env` file. If the key is missing or
Gemini is unreachable, `/api/classrooms/check` still returns a deterministic
local recommendation with `"source": "fallback"`, and Word generation uses a
local document plan.

### Run the API

```bash
uvicorn main:app --reload --port 8000
```

- API docs: <http://localhost:8000/docs>
- Health check: <http://localhost:8000/api/health>
- Standalone DB smoke test: `python database.py`

`GET /api/health` returns `200` when the API and Atlas are reachable, and
`503` with the connection error when Atlas is down. `GET /health` is an
unlisted compatibility alias that delegates to the same handler; frontend calls
and canonical documentation use `/api/health`:

```json
{
  "status": "ok",
  "service": "SHIFT — Smart Hub for ISET Facilities & Timetables",
  "version": "0.6.0",
  "timestamp": "2026-11-15T16:00:00+00:00",
  "uptime_seconds": 12.4,
  "dependencies": {
    "mongodb": { "status": "connected", "database": "it_automation", "latency_ms": 38.2 }
  }
}
```

## 1.1 Sign-in, approvals, and admin access

The workspace is gated by sign-in. Set `ADMIN_PASSWORD` to seed an active
administrator named by `ADMIN_USERNAME` (`volk` by default); without that
explicit password, no admin is seeded. Passwords use PBKDF2 with a fresh salt,
and sessions are HMAC-signed bearer tokens.

```bash
curl -X POST http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"volk","password":"your-admin-password"}'
```

`POST /api/auth/signup` always creates a `pending` `user` account. The approval
email is sent through Resend to `belhaadam17@gmail.com` with single-use
approve/reject links. Only the SHA-256 hash of the approval token is stored,
and the token expires after `APPROVAL_TOKEN_TTL_SECONDS` (48 hours by default).
Pending and rejected accounts receive `403` when they try to sign in.

All workspace routes (`/api/schedules`, `/api/classrooms`, `/api/documents`)
require `Authorization: Bearer <token>`. `/api/admin/...` additionally requires
`role == "admin"`; unauthenticated requests get `401`, while non-admins get
`403`. The Admin tab and its status/refresh controls are only rendered for an
active admin account.

## 2. Timetable parsing and classroom availability

### 2.1 Upload a timetable PDF

PDFs are supplied by the user; the repository does not bundle one. The sync
endpoint validates the extension, content type, and `%PDF-` header, writes the
bytes to a temporary file, parses it, and removes the temp file when finished:

```bash
curl -X POST http://localhost:8000/api/schedules/sync \
  -F "file=@/path/to/Emploi_du_temps_Classes_Sem2.pdf;type=application/pdf" \
  -F "week_start=2026-09-07" \
  -F "replace_existing=false"
```

Use `replace_existing=true` (or `sync_mode=replace`) when the uploaded PDF is
the complete timetable. Counts depend on the uploaded file.

**Schedule schema**

- `subject` is the course title (`module` was renamed to `subject`).
- `room` is the department room identifier (`I1`, `I5`, `I6`, `I8`, `TI1`,
  `TI2`, `C9`, `E2`, `G6`, numeric rooms, `ABS`, ...).
- `week` is the alternating-week badge (`Q1` or `Q2`) when the block has one;
  it is `null` when the session runs every week.
- `group` is derived from `week`: `Q1` → `G1`, `Q2` → `G2`, otherwise `null`.
  Room codes are never written to `group`.

For example, the lab entry `L1-TI-1` on `lundi 13:30-16:45` parses as:

```json
{
  "subject": "At. Système d'exploitation 1",
  "teacher": "KOUKA",
  "room": "I6",
  "week": "Q2",
  "group": "G2"
}
```

### 2.2 Store / upsert the schedules in MongoDB

The same upload call writes one document per course entry to the `schedules`
collection and atomically refreshes an ephemeral JSON snapshot at
`/tmp/shift/schedule_snapshot.json` (override with `SCHEDULE_SNAPSHOT_PATH`).
It is idempotent:

- entries are keyed by a deterministic `entry_key` and replaced on every sync;
- rows belonging to the same `source_file` that are no longer in the PDF are
  deleted (or all rows are deleted in `replace` mode);
- indexes are created on `entry_key` (unique), `day + slots + week`, `room`,
  and `class_name + day`;
- schedule answers and catalog lookups read the local JSON snapshot first and
  transparently rebuild it from MongoDB when it is missing, unreadable, or
  older than `SCHEDULE_SNAPSHOT_TTL_SECONDS` (default 300s; `0` disables the
  TTL).

The snapshot is a cache, never the source of truth. `backend/` and the rest of
the deployment bundle are treated as read-only; `/tmp` is the only writable
location on Vercel and is specific to each warm instance.

The exported snapshot is available as JSON:

```bash
curl http://localhost:8000/api/schedules/snapshot
```

Check the collection without loading the full payload:

```bash
curl http://localhost:8000/api/schedules/status
```

The status payload also includes the stored `week_start` used for the active
Q1/Q2 calculation, plus the distinct room codes currently in the collection.

Set `AUTO_REFRESH_SCHEDULE_SNAPSHOT=true` to rebuild the local JSON snapshot
from MongoDB during FastAPI startup. Startup failures are logged and do not
prevent the API from booting.

### 2.3 Check classroom availability

```bash
curl -X POST http://localhost:8000/api/classrooms/check \
  -H "Content-Type: application/json" \
  -d '{"day":"lundi","time_slot":"13:30-16:45","capacity_needed":30,"target_date":"2026-09-07"}'
```

- `day` accepts `lundi` … `samedi` (also `Lundi`, `lun.`, and English day names).
- `time_slot` accepts `08:30-10:00`, `8h30-10h00`, and en/em-dash variants.
- A range can overlap several periods, e.g. `08:30-11:45`; every overlapping
  course entry is considered occupied.
- `capacity_needed` is optional. Rooms with a configured capacity smaller than
  the request are marked `suitable_for_capacity: false`; rooms with unknown
  capacity remain available but the response tells the caller to verify seats.
- `target_date` is optional and defaults to the server's current date. It is
  used to choose the active alternating week, so the endpoint can answer
  “what is free next Monday?” rather than only “right now”.

**Active week filtering.** The stored `week_start` (`2026-09-07` for the
current PDF) is week 0 = `Q1`. Every seven days the week alternates:

```text
weeks_elapsed = (target_date - week_start).days // 7
active_week   = "Q1" if weeks_elapsed % 2 == 0 else "Q2"
```

Occupancy is filtered by this active week. An entry marked `Q1` does not
occupy its room during a `Q2` week (and vice versa), while entries with
`week: null` run every week and always occupy their room. For example, `I6`
is free on `lundi 13:30-16:45` on `2026-09-07` (Q1) because its only booking
in that slot is the `Q2` lab entry above.

Abbreviated response for the Q1 request:

```json
{
  "day": "lundi",
  "time_slot": "13:30-16:45",
  "requested_slots": ["13:30-15:00", "15:15-16:45"],
  "target_date": "2026-09-07",
  "week_start": "2026-09-07",
  "active_week": "Q1",
  "capacity_needed": 30,
  "total_rooms": 28,
  "available_count": 16,
  "available_room_names": ["11", "12", "ABS", "C1", "C9", "E2", "E4", "G5", "GE10", "GE11", "GER19", "I6", "I8", "I11", "I12", "TI1"],
  "suitable_room_names": ["11", "12", "ABS", "C1", "C9", "E2", "E4", "G5", "GE10", "GE11", "GER19", "I6", "I8", "I11", "I12", "TI1"],
  "occupied_rooms": ["G6", "I1", "I2", "I3", "I4", "I5", "I7", "I9", "I10", "I11(SP1)", "I12(AB17)", "TI2"],
  "occupancies": [
    {
      "room": "I1",
      "class_name": "L2-RSI-2",
      "subject": "At. BD",
      "teacher": "MSEKNI",
      "week": "Q1",
      "group": "G1",
      "time_slot": "13:30-16:45"
    }
  ],
  "source": "mongodb",
  "ai": {
    "summary": "16 of 28 rooms are free on lundi during 13:30-16:45 in the active Q1 week.",
    "recommendation": "Suggested room: 11. Capacity data is not configured for 11, so verify that it seats at least 30 people. Occupied rooms: G6, I1, I2, I3, I4, I5, I7, I9, I10, I11(SP1), I12(AB17), TI2.",
    "recommended_room": "11",
    "source": "fallback",
    "model": null,
    "error": "GEMINI_API_KEY is not configured"
  }
}
```

Without `target_date`, the server date on this machine (2026-11-15) falls in a
`Q2` week, so the same request reports `active_week: "Q2"` and marks `I6` as
occupied by the `L1-TI-1` lab session.

When Gemini is configured, `ai.source` is `"gemini"` and the model only sees
the availability data computed from MongoDB. Any room it recommends is
validated against the free-room list and the capacity filter; a hallucinated
or undersized room triggers the local fallback instead of reaching the user.

### Endpoint error behaviour

| Status | Meaning |
| --- | --- |
| `404` | Timetable PDF not found at the configured/default path |
| `409` | MongoDB is reachable but no schedules are stored yet |
| `422` | The PDF exists but could not be parsed |
| `503` | MongoDB Atlas is unavailable or schedules cannot be queried |

### Parser design

`backend/services/timetable_parser.py` uses `pdfplumber` geometry instead of
the PDF text order:

- detects the six time-slot column edges and six day-row edges from vector
  lines;
- reads each filled course rectangle, maps it to its day and one or more time
  slots;
- groups words into visual lines, then separates subject, teacher, room and
  the optional alternating-week badge;
- maps department room identifiers (`I1`, `I5`, `I6`, `I8`, `TI1`, `TI2`,
  `C9`, `E2`, `G6`, numeric rooms, ...) directly to `room`, never to `group`;
- derives `group` from `week` (`Q1` → `G1`, `Q2` → `G2`, no badge → `null`);
- handles multi-slot blocks (`slots` list), parallel sessions in half-height
  cells, alternating-week badges (`Q1`, `Q2`) and a text-layer overflow glitch
  in the source PDF;
- returns warnings per page instead of failing the whole document when one page
  is malformed; a completely unparseable PDF returns `422`.

### 2.4 Unified room & schedule Q&A

One prompt can now handle all schedule questions through
`POST /api/schedules/ask` (also available as `/api/schedule/ask`):

```bash
curl -X POST http://localhost:8000/api/schedules/ask \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Is room C9 free on Monday at 10h15-11h45?"}'
```

Gemini returns a structured `ScheduleQueryDecision` with one of three actions:

| Action | Meaning |
| --- | --- |
| `check_room_availability` | Is a specific room free or occupied? Requires `room`. |
| `find_available_rooms` | Which rooms are free for the requested day/time/badge? |
| `query_schedule` | General questions about classes, teachers, subjects, rooms, days and times. |

Extracted filters are `room`, `day`, `date`, `time_slot`, `week_badge`, `group`,
`class_name`, `teacher`, `subject` and `confidence`. The router uses the same
`GEMINI_MODEL` rotation, 30-second attempt timeout and 75-second total budget
as Word generation. Low confidence (`< 0.6`), missing API keys, timeouts or
invalid responses switch to deterministic parsing. A `check_room_availability`
decision without a room is coerced to `find_available_rooms` when a
day/time/badge filter exists, otherwise to `query_schedule`.

`Q1`/`Q2` are treated as alternating-week badges (`G1`/`G2` groups), never
physical rooms. The active week is derived from `date` using the existing anchor
`week_start = 2026-09-07` (or the most recent stored timetable week start). All
Mongo queries are read-only and restricted to allowlisted schedule fields with
escaped values.

The JSON response contains the resolved `action`/`filters`, a natural-language
`answer` in the prompt's language, `available`, `conflicts`, `available_rooms`
when relevant, and `matching_sessions` with the underlying timetable records.
The dashboard exposes this through a single **Room & Schedule Assistant** prompt.

## 3. Word document generation

Part 3 adds Word-only document automation. Excel generation is intentionally
not implemented yet: `doc_type: "excel"` returns `400`.

Generation is prompt-driven. Gemini (`GEMINI_MODEL`, default
`gemini-3.8-flash`) returns a structured routing decision:

| Action | Result |
| --- | --- |
| `use_blueprint` | An allowlisted `.docx` is copied with no changes or an optional date update. |
| `modify_blueprint` | Targeted edits are applied on a copy of an allowlisted `.docx`. |
| `create_new` | A clean `.docx` is built from Gemini's `design_spec` (Option A). |

With no `blueprint_id` (or an empty string) the router is in **Auto mode**: it
uses a blueprint only when the request clearly matches an allowlisted template.
Phrases such as `from scratch`, `without blueprint`, `new document`, `sans
modèle` or `nouveau document` always force `create_new`. Low-confidence or
invalid blueprint selections are hard-gated to `create_new`. An explicit
allowlisted `blueprint_id` still overrides Auto mode.

#### Option A: Gemini-controlled `design_spec`

Every `create_new` decision carries a `design_spec` that controls styling and
visual block order. Gemini chooses these values from the prompt's topic and
language; the deterministic fallback produces a clean default design when
Gemini is unavailable.

| Field | Meaning |
| --- | --- |
| `font_name`, `base_font_size_pt` | Base font family and size (renderer clamps to 8-36 pt). |
| `margin_inches`, `orientation` | Uniform page margin (0.4-2.0 in) and `portrait`/`landscape`. |
| `primary_hex`, `accent_hex` | Heading/title and accent colors. |
| `callout_bg_hex`, `table_header_hex`, `table_stripe_hex` | Callout, table header and alternating-row colors. |
| `header_text`, `footer_text`, `include_page_numbers` | Optional running header/footer and a `PAGE` field. |
| `blocks` | Ordered content blocks. |

Supported block `kind` values are `title_block`, `heading`, `paragraph`,
`callout`, `bullet_list`, `numbered_list`, `table`, `page_break`, and
`signature_block`. Blocks may set `title`, `subtitle`, `kicker`, `level`,
`text`, `bold`, `italic`, `align`, `items`, `caption`, `headers`, `rows`,
`fill_hex`, `border_hex`, `signatory_role`, and `signatory_name`.

`build_standalone_document()` sanitizes every value before handing it to
`python-docx`: invalid hex colors fall back to the palette defaults, font
sizes and margins are clamped, alignment is limited to `left`/`center`/
`right`/`justify`, heading levels are clamped to 1-6, and oversized tables are
capped and padded to a consistent shape. Only `create_new` uses this renderer;
`use_blueprint` and `modify_blueprint` still edit a copy of the selected
template.

For backward compatibility, older clients may still send the `new_doc`
payload (`title`, `subtitle`, `date_line`, `header_note`, `sections`, `tables`,
`signature_block`). It is adapted into the same block pipeline. Date, header
note and signature blocks are only rendered when present, so unrelated
standalone documents never receive a forced `Radès, le ...` line.

Blueprints are restricted to an explicit allowlist: two bundled `Liste des
Besoins` templates shipped in `backend/blueprints/`, plus custom templates
stored durably in the MongoDB `blueprints` collection. A blueprint reference
outside that allowlist is rejected, and any route that points to a
missing/non-allowlisted id is hard-gated to `create_new`. Templates are opened
in memory or materialized briefly under `/tmp`, so originals are never
modified.

Custom uploads survive cold starts, redeploys and multiple Vercel instances
because MongoDB stores the binary payload plus metadata. The filesystem is only
used while a generator needs a real path; the temporary file is removed in a
`finally` block afterwards.

### 3.1 List durable and bundled blueprints

```bash
curl http://localhost:8000/api/blueprints
```

```json
{
  "count": 2,
  "allowlisted": true,
  "blueprints": [
    {
      "id": "custom-liste-des-besoins-2024",
      "name": "Liste des Besoins 2024",
      "filename": "Liste des Besoins 2024.docx",
      "title": "Liste des Besoins 2024",
      "description": "Modèle importé et stocké dans MongoDB.",
      "source": "uploaded",
      "location": "mongodb",
      "storage": "mongodb",
      "format": "docx",
      "size_bytes": 48633,
      "modified_at": "2026-11-14T19:55:01+00:00",
      "structure": {
        "headings": ["LISTE DES BESOINS"],
        "tables": [
          {
            "index": 0,
            "header": ["N°", "Désignation", "Quantité"],
            "row_count": 6,
            "column_count": 3,
            "kind": "table"
          }
        ],
        "paragraph_count": 12,
        "table_count": 4
      }
    }
  ],
  "storage": "mongodb+filesystem",
  "upload_directory": "mongodb:blueprints"
}
```

The legacy Word-only allowlist remains available at
`GET /api/documents/blueprints`.

### 3.2 Upload, download and delete a custom blueprint

`POST /api/blueprints/upload` accepts `.docx`, `.pptx`, and `.xlsx`. Anything
else (or an unreadable/empty file) returns `400`; a MongoDB outage returns
`503`. Use `?overwrite=true` to replace an existing template with the same
filename; otherwise a numbered filename is chosen.

```bash
curl -X POST http://localhost:8000/api/blueprints/upload \
  -F "file=@/path/to/Custom Template.docx"

curl -OJ http://localhost:8000/api/blueprints/<blueprint_id>/download
curl -X DELETE http://localhost:8000/api/blueprints/<blueprint_id>
```

Bundled templates are read-only, so deleting one returns `404`.

### 3.3 Generate a document

`POST /api/documents/generate` supports `doc_type: "word"`, `"pptx"`, and
`"xlsx"` (`"excel"` is accepted as an alias for `"xlsx"`). Free-form prompt;
the router chooses the mode automatically for Word:

```bash
curl -X POST http://localhost:8000/api/documents/generate \
  -H "Content-Type: application/json" \
  -d '{
    "doc_type": "word",
    "prompt": "Add 10 HDMI cables and remove scotch from the Liste des Besoins, date 22/11/2026",
    "output_name": "Liste des Besoins - novembre 2026.docx"
  }' \
  --output "Liste des Besoins - novembre 2026.docx"
```

Force an allowlisted template with `blueprint_id`:

```bash
curl -X POST http://localhost:8000/api/documents/generate \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "Use this template and update the date to today.",
    "blueprint_id": "liste-besoins-sept-2024"
  }' \
  --output "Liste des Besoins - aujourd hui.docx"
```

Standalone document, optionally enriched with stored schedules for a class:

```bash
curl -X POST http://localhost:8000/api/documents/generate \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "Prepare a clean timetable handout with a notes section.",
    "target_class": "L1-TI-1"
  }' \
  --output "Emploi du temps L1-TI-1.docx"
```

PowerPoint and Excel are generated from validated plans (Gemini when
available, deterministic fallback otherwise):

```bash
curl -X POST http://localhost:8000/api/documents/generate \
  -H "Content-Type: application/json" \
  -d '{
    "doc_type": "pptx",
    "prompt": "Create a 6-slide overview of the L1-TI timetable.",
    "target_class": "L1-TI-1",
    "output_name": "L1-TI overview.pptx"
  }' \
  --output "L1-TI overview.pptx"

curl -X POST http://localhost:8000/api/documents/generate \
  -H "Content-Type: application/json" \
  -d '{
    "doc_type": "xlsx",
    "prompt": "Build a room-usage workbook with one sheet per class.",
    "output_name": "Room usage.xlsx"
  }' \
  --output "Room usage.xlsx"
```

The legacy fields `subject`, `instructions`, `blueprint_name` and `output_name`
are still accepted. `blueprint_name` resolves only against the allowlist.
`target_class` only triggers a read-only MongoDB `schedules` lookup — stored
schedules are never modified. Word generation requires a `.docx` blueprint;
PowerPoint/Excel requests generate a new file and ignore `blueprint_id`.

The Word response is a downloadable `.docx`:

```text
Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document
Content-Disposition: attachment; filename="..."
X-Doc-Action: modify_blueprint
X-Blueprint-Used: liste-besoins-2024
X-AI-Source: gemini | fallback
X-AI-Model: gemini-2.5-flash-lite | fallback
X-Applied-Edits: 3
X-Doc-Summary: <percent-encoded UTF-8 summary>
X-Doc-Explanation: <percent-encoded UTF-8 routing explanation>
```

**Error behaviour**

| Status | Meaning |
| --- | --- |
| `400` | Invalid/empty upload, unreadable blueprint, non-allowlisted blueprint, or Word generation given a non-`.docx` blueprint |
| `404` | Explicit allowlisted blueprint is missing |
| `500` | Structured document rendering produced an empty/failed file |
| `503` | MongoDB is unavailable for blueprints or `target_class`, or the planner/router failed |

Without `GEMINI_API_KEY`, or if every Gemini attempt fails, routing and planning
continue with a deterministic local fallback. The `X-AI-Source` response header
reports `gemini` or `fallback`, and `X-AI-Model` reports the model that succeeded
(or `fallback`). The `X-Doc-Summary` and `X-Doc-Explanation` headers are
percent-encoded UTF-8 so the UI can show them safely.

Routing tries `GEMINI_MODEL` first, then `GEMINI_FALLBACK_MODELS` (default:
`gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.1-flash-lite,gemini-2.5-flash-lite,gemini-2.5-flash`).
Each attempt uses `GEMINI_TIMEOUT_SECONDS` (default `30`); timeouts, `404`,
`429` and `5xx` responses rotate to the next model within the overall
`GEMINI_TOTAL_TIMEOUT_SECONDS` budget (default `75`).

## 4. Frontend setup

```bash
cd frontend
npm install
```

`NEXT_PUBLIC_API_URL` is optional. Leave it unset or empty to use same-origin
requests; `/api/*` is then rewritten to the FastAPI service on Vercel. For local
development against a FastAPI server running on a separate port, set it in
`frontend/.env.local` to that server's origin, without surrounding quotes or a
trailing slash.

On Vercel, leave `NEXT_PUBLIC_API_URL` unset. The frontend then uses
same-origin requests and `/api/*` is rewritten to the FastAPI service, so no
separate backend URL is needed.

Start the dev server:

```bash
npm run dev
```

Open <http://localhost:3000>; the dashboard shows the live API + Atlas status
from `GET /api/health`, plus a **Document Assistant** section. Choose Word,
PowerPoint or Excel, enter a free-form prompt, and optionally pick a saved
Word style or `target_class`. Use the upload control to add a
`.docx`/`.pptx`/`.xlsx` blueprint and the delete control to remove a saved
(non-bundled) style. The interface intentionally does not display routing/mode
badges; it only shows a concise summary and the download link.

## 5. Deploy on Vercel

The root `vercel.json` uses [Vercel Services](https://vercel.com/docs/services)
to deploy both apps from one repository:

- `frontend/` is built with Next.js and owns `/`.
- `backend/` is built with the FastAPI runtime from `main:app` and owns
  `/api` and `/api/*`.
- `api/index.py` is an optional standalone ASGI entrypoint that adds `backend/`
  to `sys.path` from the file location, so imports never depend on a writable
  working directory.
- No service bindings are required. The frontend is a client-side app, so
  browser requests to `/api/*` use the public rewrite above. A `service`
  binding is only needed if Next.js server-side code later calls the backend
  directly; bindings are not available to browser code or at build time.

Set these environment variables in the Vercel project (Production and Preview):

```dotenv
MONGODB_URI=mongodb+srv://...
MONGODB_DB=it_automation
GEMINI_API_KEY=...
AUTH_SECRET=...
CORS_ORIGINS=https://<your-project>.vercel.app
PUBLIC_API_URL=https://<your-project>.vercel.app
```

The deployment filesystem is read-only except for `/tmp`, which is ephemeral
and per-instance. Consequently:

- the schedule snapshot defaults to `/tmp/shift/schedule_snapshot.json` and is
  rebuilt from MongoDB whenever it is missing, unreadable, or stale;
- uploaded timetable PDFs are parsed immediately and removed in `finally`;
- blueprint uploads are stored in MongoDB and only materialized under `/tmp`
  while a document is being generated.

Nothing needs to be written to the repository at runtime. MongoDB Atlas is the
durable source of truth for schedules and blueprints.

## Notes

- **Driver:** `database.py` uses PyMongo's native async client
  (`AsyncMongoClient`). Motor is included in `requirements.txt` for
  compatibility but is deprecated and not imported by the app.
- **CORS:** add every frontend origin to `CORS_ORIGINS` (comma-separated).
- **Secrets:** `.env` files are git-ignored; only `.env.example` is committed.
- **MongoDB collections:** `schedules` stores one document per course entry plus
  `imported_at`; `blueprints` stores validated `.docx`/`.pptx`/`.xlsx` payloads
  plus metadata. Schedule reads only happen when `target_class` is supplied.
- **Blueprints:** bundled examples ship in `backend/blueprints/`; custom
  uploads are stored in MongoDB and take resolution priority. All usable
  templates must be in the explicit allowlist; routing never accepts an invented
  blueprint id. Bundled files are read-only.
- **Document formats:** Word (`.docx`), PowerPoint (`.pptx`) and Excel
  (`.xlsx`) are supported by `POST /api/documents/generate`. `python-docx`,
  `python-pptx` and `openpyxl` are listed in `backend/requirements.txt`.

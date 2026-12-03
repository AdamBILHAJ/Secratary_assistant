"""FastAPI entry point for SHIFT (Smart Hub for ISET Facilities & Timetables)."""

from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# Load backend/.env before any module reads ADMIN_USERNAME / ADMIN_PASSWORD.
load_dotenv(Path(__file__).resolve().parent / ".env")

from database import close_database, ping_database  # noqa: E402
from routes import admin, auth, blueprints, classrooms, documents, schedules
from services.auth_service import seed_admin_user
from services.schedule_store import refresh_snapshot_from_mongo

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

APP_NAME = "SHIFT"
APP_TAGLINE = "Smart Hub for ISET Facilities & Timetables"
APP_BRAND = f"{APP_NAME} — {APP_TAGLINE}"
APP_VERSION = "0.6.0"
STARTED_AT = time.time()

CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]


def _env_flag(name: str, default: bool = False) -> bool:
    value = os.getenv(name, "").strip().lower()
    if not value:
        return default
    return value in {"1", "true", "yes", "on"}


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Warm up Atlas, refresh the local cache, then release the client."""
    result = await ping_database()
    if result["status"] == "connected":
        logger.info("MongoDB Atlas connected (%s ms)", result["latency_ms"])
    else:
        logger.warning(
            "MongoDB Atlas unavailable at startup: %s", result.get("error", "unknown")
        )

    if result["status"] == "connected":
        try:
            seeded = await seed_admin_user()
            if seeded["status"] == "skipped":
                logger.info("Admin seeding skipped: %s", seeded["reason"])
            elif seeded["status"] == "exists":
                logger.debug("Admin account %r already active", seeded["username"])
            else:
                logger.info(
                    "Admin account %r is %s", seeded["username"], seeded["status"]
                )
        except Exception as exc:
            logger.warning("Admin seeding skipped: %s", exc)

    if _env_flag("AUTO_REFRESH_SCHEDULE_SNAPSHOT") and result["status"] == "connected":
        try:
            snapshot = await refresh_snapshot_from_mongo()
            logger.info(
                "Refreshed schedule snapshot with %s sessions",
                snapshot["counts"]["sessions"],
            )
        except Exception as exc:
            logger.warning("Schedule snapshot refresh skipped: %s", exc)

    yield
    await close_database()


app = FastAPI(
    title=APP_BRAND,
    version=APP_VERSION,
    description=f"REST API for {APP_BRAND}.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(schedules.router, prefix="/api/schedules")
app.include_router(classrooms.router, prefix="/api/classrooms")
app.include_router(documents.router, prefix="/api/documents")
app.include_router(blueprints.router, prefix="/api")

# Singular compatibility alias for clients using the documented example path.
app.add_api_route(
    "/api/schedule/ask",
    schedules.ask_schedule,
    methods=["POST"],
    include_in_schema=False,
)


@app.get("/", include_in_schema=False)
async def root() -> dict[str, str]:
    return {
        "service": APP_BRAND,
        "docs": "/docs",
        "health": "/api/health",
        "auth_signup": "/api/auth/signup",
        "auth_login": "/api/auth/login",
        "admin_overview": "/api/admin/overview",
        "schedule_sync": "/api/schedules/sync",
        "schedule_sync_status": "/api/schedules/sync/status",
        "schedule_snapshot": "/api/schedules/snapshot",
        "schedule_ask": "/api/schedules/ask",
        "classroom_check": "/api/classrooms/check",
        "document_blueprints": "/api/documents/blueprints",
        "document_generate": "/api/documents/generate",
    }


@app.get("/api/health", tags=["system"])
async def health_check() -> JSONResponse:
    """Health check for the API server and the MongoDB Atlas connection."""
    mongodb = await ping_database()
    is_healthy = mongodb["status"] == "connected"

    return JSONResponse(
        status_code=200 if is_healthy else 503,
        content={
            "status": "ok" if is_healthy else "degraded",
            "service": APP_BRAND,
            "version": APP_VERSION,
            "timestamp": datetime.now(UTC).isoformat(),
            "uptime_seconds": round(time.time() - STARTED_AT, 1),
            "dependencies": {"mongodb": mongodb},
        },
    )


# Unlisted compatibility alias for external probes, browser checks and legacy
# clients. It intentionally delegates to the canonical handler above.
app.add_api_route(
    "/health",
    health_check,
    methods=["GET"],
    include_in_schema=False,
)

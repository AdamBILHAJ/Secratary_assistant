"""Authentication, environment admin seeding, and Resend approval flow.

The app uses stateless, HMAC-signed bearer tokens for active sessions and
PBKDF2 password hashes with a fresh salt per user. Sign-ups create pending
accounts with a single-use approval token; only the SHA-256 digest of that
token is stored in MongoDB.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import html
import json
import logging
import os
import re
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from bson.errors import InvalidId
from bson.objectid import ObjectId
from fastapi import Depends, Header, HTTPException
from pymongo import ReturnDocument

from database import get_collection

logger = logging.getLogger(__name__)

USERS_COLLECTION = "users"
APPROVAL_RECIPIENT = "belhaadam17@gmail.com"
RESEND_EMAILS_URL = "https://api.resend.com/emails"
USERNAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PBKDF2_ITERATIONS = 200_000

DEFAULT_ADMIN_USERNAME = "volk"
DEFAULT_SESSION_SECRET = "dev-only-change-me"
DEFAULT_FROM_EMAIL = (
    "SHIFT — Smart Hub for ISET Facilities & Timetables <onboarding@resend.dev>"
)


def _clean(value: Any) -> str:
    return str(value or "").strip()


def _normalized(value: Any) -> str:
    """Trim and lower-case a username or email for comparison."""
    return _clean(value).lower()


def _exact_case_insensitive(value: str) -> dict[str, str]:
    """Match a legacy username/email that may not have been stored lower-cased."""
    return {"$regex": f"^{re.escape(value)}$", "$options": "i"}


def _conflict_status(document: dict[str, Any]) -> str:
    """Return the account status relevant to a sign-up conflict."""
    status = _normalized(document.get("status"))
    return status if status in {"pending", "rejected"} else "active"


def _conflict_detail(conflicts: list[dict[str, str]]) -> dict[str, Any]:
    """Build a structured ``409`` detail describing each conflicting field."""
    labels = {"username": "username", "email": "email address"}
    messages: list[str] = []
    for conflict in conflicts:
        label = labels.get(conflict["field"], conflict["field"])
        status = conflict["status"]
        if status == "pending":
            messages.append(
                f"This {label} is already awaiting administrator approval."
            )
        elif status == "rejected":
            messages.append(
                f"This {label} belongs to a rejected account. Contact the administrator."
            )
        else:
            messages.append(f"This {label} is already registered.")
    return {
        "code": "signup_conflict",
        "conflicts": conflicts,
        "message": " ".join(messages) or "That username or email is already registered.",
    }


def _env_int(name: str, default: int) -> int:
    try:
        value = int(_clean(os.getenv(name, "")))
    except ValueError:
        return default
    return value if value > 0 else default


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def admin_username() -> str:
    """Return the explicit admin username, defaulting to ``volk``."""
    return _clean(os.getenv("ADMIN_USERNAME", DEFAULT_ADMIN_USERNAME)).lower() or (
        DEFAULT_ADMIN_USERNAME
    )


def session_ttl_seconds() -> int:
    return _env_int("AUTH_SESSION_TTL_SECONDS", 7 * 24 * 60 * 60)


def approval_ttl_seconds() -> int:
    return _env_int("APPROVAL_TOKEN_TTL_SECONDS", 48 * 60 * 60)


def users_collection():
    """Return the users collection; patchable in tests."""
    return get_collection(USERS_COLLECTION)


def hash_password(password: str) -> str:
    """Hash a password with a fresh per-user salt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${_b64encode(salt)}${_b64encode(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    """Verify a password against a stored PBKDF2 hash."""
    try:
        algorithm, iterations, salt, expected = _clean(encoded).split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        actual = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            _b64decode(salt),
            int(iterations),
        )
    except (TypeError, ValueError):
        return False
    return hmac.compare_digest(actual, _b64decode(expected))


def public_user(user: dict[str, Any]) -> dict[str, Any]:
    """Return database user fields that are safe for API responses."""
    identifier = user.get("_id", user.get("id", ""))
    return {
        "id": str(identifier),
        "username": user.get("username", ""),
        "email": user.get("email"),
        "full_name": user.get("full_name", ""),
        "role": user.get("role", "user"),
        "status": user.get("status", "pending"),
        "created_at": user.get("created_at"),
    }


def _session_secret() -> str:
    secret = _clean(os.getenv("AUTH_SECRET", "")) or _clean(
        os.getenv("SESSION_SECRET", "")
    )
    if not secret:
        logger.warning(
            "AUTH_SECRET is not set; using a development-only session secret."
        )
        return DEFAULT_SESSION_SECRET
    return secret


def create_session_token(user: dict[str, Any]) -> str:
    """Create an HMAC-signed bearer token for an active user."""
    now = int(time.time())
    payload = {
        "sub": str(user.get("_id", user.get("id", ""))),
        "username": user.get("username", ""),
        "role": user.get("role", "user"),
        "iat": now,
        "exp": now + session_ttl_seconds(),
    }
    body = _b64encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signature = _b64encode(
        hmac.new(_session_secret().encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    )
    return f"{body}.{signature}"


def decode_session_token(token: str) -> dict[str, Any]:
    """Validate a bearer token and return its payload."""
    body, separator, signature = _clean(token).partition(".")
    if not separator or not body or not signature or "." in signature:
        raise HTTPException(status_code=401, detail="Invalid session token.")

    expected = _b64encode(
        hmac.new(_session_secret().encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(signature, expected):
        raise HTTPException(status_code=401, detail="Invalid session token.")

    try:
        payload = json.loads(_b64decode(body))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid session token.") from None

    if not isinstance(payload, dict) or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Invalid session token.")
    try:
        expires = int(payload.get("exp", 0))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid session token.") from None
    if expires <= int(time.time()):
        raise HTTPException(status_code=401, detail="Session expired. Sign in again.")
    return payload


async def get_current_user(
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    """FastAPI dependency requiring a valid active session."""
    value = _clean(authorization)
    if not value.lower().startswith("bearer "):
        raise HTTPException(
            status_code=401,
            detail="Sign in to continue.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_session_token(value[7:].strip())
    try:
        user = await users_collection().find_one({"_id": ObjectId(payload["sub"])})
    except InvalidId:
        raise HTTPException(status_code=401, detail="Invalid session token.") from None

    if not user or user.get("status") != "active":
        raise HTTPException(status_code=401, detail="This account cannot sign in.")
    return user


async def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """FastAPI dependency requiring an active admin account."""
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Administrator access required.")
    return user


async def seed_admin_user(*, force: bool = False) -> dict[str, Any]:
    """Idempotently seed the active admin named by ``ADMIN_USERNAME``.

    Seeding is skipped entirely unless ``ADMIN_PASSWORD`` is explicitly set to
    a non-empty value. An existing account keeps its password hash on normal
    startup; pass ``force=True`` when the configured password must be applied.
    """
    username = admin_username()
    password = _clean(os.getenv("ADMIN_PASSWORD", ""))
    if not password:
        return {
            "status": "skipped",
            "username": username,
            "reason": "ADMIN_PASSWORD is not set.",
        }

    collection = users_collection()
    existing = await collection.find_one({"username": username})
    now = _utcnow()
    approval_fields = {
        "approval_token_hash": "",
        "approval_token_expires_at": "",
        "approval_token_created_at": "",
    }

    if existing and not force:
        required = {"role": "admin", "status": "active"}
        needs_update = any(
            existing.get(field) != value for field, value in required.items()
        ) or any(field in existing for field in approval_fields)
        if needs_update:
            await collection.update_one(
                {"_id": existing.get("_id", username)},
                {
                    "$set": {**required, "updated_at": now},
                    "$unset": approval_fields,
                },
            )
            status = "updated"
        else:
            status = "exists"
        return {
            "status": status,
            "username": username,
            "password_updated": False,
        }

    await collection.update_one(
        {"username": username},
        {
            "$set": {
                "username": username,
                "full_name": "Workspace administrator",
                "role": "admin",
                "status": "active",
                "password_hash": hash_password(password),
                "updated_at": now,
            },
            "$setOnInsert": {"created_at": now},
            "$unset": approval_fields,
        },
        upsert=True,
    )
    return {
        "status": "updated" if existing else "seeded",
        "username": username,
        "password_updated": True,
    }


async def authenticate_user(identifier: str, password: str) -> dict[str, Any]:
    """Authenticate by username or email and issue a signed session."""
    identity = _clean(identifier).lower()
    if not identity or not password:
        raise HTTPException(
            status_code=400, detail="Username or email and password are required."
        )

    user = await users_collection().find_one(
        {"$or": [{"username": identity}, {"email": identity}]}
    )
    if not user or not verify_password(password, user.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    status = user.get("status")
    if status == "pending":
        raise HTTPException(
            status_code=403,
            detail="Your account is pending admin approval.",
        )
    if status == "rejected":
        raise HTTPException(status_code=403, detail="This account was rejected.")
    if status != "active":
        raise HTTPException(status_code=403, detail="This account cannot sign in.")

    return {
        "token": create_session_token(user),
        "token_type": "bearer",
        "expires_in": session_ttl_seconds(),
        "user": public_user(user),
    }


def _api_base_url() -> str:
    return (_clean(os.getenv("PUBLIC_API_URL", "")) or "http://localhost:8000").rstrip("/")


def _approval_email_text(username: str, approve_url: str, reject_url: str) -> str:
    return (
        f"New workspace sign-up from {username}.\n\n"
        f"Approve: {approve_url}\n"
        f"Reject: {reject_url}\n\n"
        "These links are single-use and expire automatically."
    )


def _approval_email_html(username: str, approve_url: str, reject_url: str) -> str:
    name = html.escape(username)
    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a">
      <h2 style="margin:0 0 12px;font-size:18px">New workspace sign-up</h2>
      <p style="margin:0 0 20px;font-size:14px;line-height:22px">
        <strong>{name}</strong> requested access to the ISET Radès IT workspace.
      </p>
      <p style="margin:0 0 20px">
        <a href="{approve_url}" style="background:#0066cc;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none">Approve account</a>
      </p>
      <p style="margin:0 0 20px">
        <a href="{reject_url}" style="color:#334155;padding:10px 18px;border:1px solid #e2e8f0;border-radius:8px;text-decoration:none">Reject account</a>
      </p>
      <p style="margin:0;font-size:12px;color:#475569">
        Links are single-use and expire after {approval_ttl_seconds() // 3600} hours.
      </p>
    </div>
    """.strip()


def _post_to_resend(api_key: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Perform the blocking Resend HTTP call off the event loop."""
    request = Request(
        RESEND_EMAILS_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "it-department-automation",
        },
        method="POST",
    )
    with urlopen(request, timeout=10) as response:  # noqa: S310 - fixed HTTPS URL
        body = response.read().decode("utf-8")
    if not body:
        return {}
    result = json.loads(body)
    return result if isinstance(result, dict) else {}


async def send_approval_email(
    *,
    username: str,
    approve_url: str,
    reject_url: str,
    recipients: list[str] | None = None,
) -> dict[str, Any]:
    """Send the approval decision email through Resend."""
    api_key = _clean(os.getenv("RESEND_API_KEY", ""))
    to = list(recipients or [APPROVAL_RECIPIENT])
    if not api_key:
        logger.warning("RESEND_API_KEY is not set; approval email was not sent.")
        return {"sent": False, "to": to, "error": "RESEND_API_KEY is not configured."}

    payload = {
        "from": _clean(os.getenv("RESEND_FROM_EMAIL", "")) or DEFAULT_FROM_EMAIL,
        "to": to,
        "subject": f"Approve workspace access for {username}",
        "text": _approval_email_text(username, approve_url, reject_url),
        "html": _approval_email_html(username, approve_url, reject_url),
    }
    try:
        result = await asyncio.to_thread(_post_to_resend, api_key, payload)
    except (HTTPError, URLError, TimeoutError, ValueError) as exc:
        logger.warning("Resend approval email failed: %s", exc)
        return {"sent": False, "to": to, "error": str(exc)}
    return {"sent": True, "to": to, "id": result.get("id")}


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def register_pending_user(
    *,
    full_name: str,
    username: str,
    email: str,
    password: str,
) -> dict[str, Any]:
    """Create a pending user and notify the administrator through Resend."""
    name = _normalized(username)
    address = _normalized(email)
    display_name = _clean(full_name)

    if not USERNAME_PATTERN.fullmatch(name):
        raise HTTPException(
            status_code=422,
            detail="Username must be 3-32 characters using letters, numbers, dot, dash, or underscore.",
        )
    if not EMAIL_PATTERN.fullmatch(address):
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    if len(password) < 8:
        raise HTTPException(
            status_code=422, detail="Password must be at least 8 characters."
        )
    if not display_name:
        display_name = name

    collection = users_collection()
    username_match, email_match = await asyncio.gather(
        collection.find_one({"username": _exact_case_insensitive(name)}),
        collection.find_one({"email": _exact_case_insensitive(address)}),
    )
    conflicts: list[dict[str, str]] = []
    if username_match:
        conflicts.append(
            {"field": "username", "status": _conflict_status(username_match)}
        )
    if email_match:
        conflicts.append({"field": "email", "status": _conflict_status(email_match)})
    if conflicts:
        raise HTTPException(status_code=409, detail=_conflict_detail(conflicts))

    token = secrets.token_urlsafe(32)
    now = _utcnow()
    expires_at = now + timedelta(seconds=approval_ttl_seconds())
    document = {
        "username": name,
        "email": address,
        "full_name": display_name,
        "password_hash": hash_password(password),
        "role": "user",
        "status": "pending",
        "created_at": now,
        "updated_at": now,
        "approval_token_hash": _hash_token(token),
        "approval_token_created_at": now,
        "approval_token_expires_at": expires_at,
    }
    result = await collection.insert_one(document)
    document["_id"] = result.inserted_id

    approve_url = (
        f"{_api_base_url()}/api/auth/approve?token={quote(token, safe='')}"
    )
    reject_url = f"{_api_base_url()}/api/auth/reject?token={quote(token, safe='')}"
    email_result = await send_approval_email(
        username=name,
        approve_url=approve_url,
        reject_url=reject_url,
        recipients=[APPROVAL_RECIPIENT],
    )

    return {
        "user": public_user(document),
        "email": email_result,
        "approval_expires_at": expires_at,
    }


async def decide_signup(token: str, *, approve: bool) -> dict[str, Any]:
    """Consume a one-time approval token and activate or reject the account."""
    token_hash = _hash_token(_clean(token))
    if token_hash == _hash_token(""):
        raise HTTPException(status_code=400, detail="Approval token is required.")

    now = _utcnow()
    status = "active" if approve else "rejected"
    user = await users_collection().find_one_and_update(
        {
            "approval_token_hash": token_hash,
            "status": "pending",
            "approval_token_expires_at": {"$gt": now},
        },
        {
            "$set": {
                "status": status,
                "decided_at": now,
                "updated_at": now,
                "role": "user",
            },
            "$unset": {
                "approval_token_hash": "",
                "approval_token_created_at": "",
                "approval_token_expires_at": "",
            },
        },
        return_document=ReturnDocument.AFTER,
    )
    if user:
        return public_user(user)

    candidate = await users_collection().find_one({"approval_token_hash": token_hash})
    expires_at = candidate.get("approval_token_expires_at") if candidate else None
    if isinstance(expires_at, datetime) and expires_at <= now:
        raise HTTPException(status_code=410, detail="This approval link has expired.")
    raise HTTPException(
        status_code=400,
        detail="This approval link is invalid or has already been used.",
    )


async def count_pending_users() -> int | None:
    """Return the pending sign-up count, or ``None`` when MongoDB is unavailable."""
    try:
        return await users_collection().count_documents({"status": "pending"})
    except Exception as exc:  # admin status should degrade, not fail
        logger.warning("Could not count pending users: %s", exc)
        return None

"""Tests for admin seeding, sign-in/sign-up, Resend approval, and admin guards.

Run from the repository root with::

    python -m unittest discover -s backend/tests -v
"""

from __future__ import annotations

import asyncio
import re
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import routes.admin as admin_route  # noqa: E402
import services.auth_service as auth_service  # noqa: E402
from auth_support import TEST_ADMIN, apply_test_auth  # noqa: E402
from main import app  # noqa: E402
from routes.auth import get_current_user  # noqa: E402


class FakeUsersCollection:
    """Minimal async stand-in for the MongoDB users collection."""

    def __init__(self) -> None:
        self.documents: list[dict] = []

    @staticmethod
    def _matches(query: dict, document: dict) -> bool:
        for field, expected in query.items():
            if field == "$or":
                if not any(FakeUsersCollection._matches(item, document) for item in expected):
                    return False
                continue
            if field == "$and":
                if not all(FakeUsersCollection._matches(item, document) for item in expected):
                    return False
                continue
            actual = document.get(field)
            if isinstance(expected, dict) and "$regex" in expected:
                flags = (
                    re.IGNORECASE
                    if "i" in str(expected.get("$options", ""))
                    else 0
                )
                if not re.search(str(expected["$regex"]), str(actual or ""), flags):
                    return False
                continue
            if isinstance(expected, dict) and "$gt" in expected:
                if actual is None or actual <= expected["$gt"]:
                    return False
                continue
            if actual != expected:
                return False
        return True

    def _find(self, query: dict) -> dict | None:
        return next(
            (document for document in self.documents if self._matches(query, document)),
            None,
        )

    async def find_one(self, query: dict) -> dict | None:
        return self._find(query)

    async def insert_one(self, document: dict):
        inserted_id = auth_service.ObjectId()
        stored = dict(document)
        stored["_id"] = inserted_id
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=inserted_id)

    async def update_one(self, query: dict, update: dict, *, upsert: bool = False):
        document = self._find(query)
        if document is None and upsert:
            document = {"_id": auth_service.ObjectId()}
            document.update(update.get("$setOnInsert", {}))
            self.documents.append(document)
        if document is None:
            return SimpleNamespace(matched_count=0)
        document.update(update.get("$set", {}))
        for field in update.get("$unset", {}):
            document.pop(field, None)
        return SimpleNamespace(matched_count=1)

    async def find_one_and_update(self, query: dict, update: dict, *, return_document):
        document = self._find(query)
        if document is None:
            return None
        document.update(update.get("$set", {}))
        for field in update.get("$unset", {}):
            document.pop(field, None)
        return dict(document) if return_document == auth_service.ReturnDocument.AFTER else None

    async def count_documents(self, query: dict) -> int:
        return sum(1 for document in self.documents if self._matches(query, document))

    def add_user(self, **overrides) -> dict:
        document = {
            "username": "member",
            "email": "member@example.com",
            "full_name": "Workspace member",
            "password_hash": auth_service.hash_password("Password123"),
            "role": "user",
            "status": "active",
            "created_at": datetime.now(UTC),
        }
        document.update(overrides)
        asyncio.run(self.insert_one(document))
        return self.documents[-1]


ADMIN_ENV = {"ADMIN_USERNAME": "volk", "ADMIN_PASSWORD": "StrongPassword123"}


class AuthServiceTests(unittest.TestCase):
    def test_admin_seeding_requires_explicit_password(self) -> None:
        collection = FakeUsersCollection()
        with (
            patch.dict("os.environ", {"ADMIN_PASSWORD": ""}, clear=True),
            patch.object(auth_service, "users_collection", return_value=collection),
        ):
            result = asyncio.run(auth_service.seed_admin_user())

        self.assertEqual(result["status"], "skipped")
        self.assertEqual(collection.documents, [])

    def test_admin_seeding_is_idempotent_and_uses_custom_username(self) -> None:
        collection = FakeUsersCollection()
        environment = {"ADMIN_USERNAME": "opsadmin", "ADMIN_PASSWORD": "StrongPassword123"}
        with (
            patch.dict("os.environ", environment, clear=True),
            patch.object(auth_service, "users_collection", return_value=collection),
        ):
            first = asyncio.run(auth_service.seed_admin_user())
            first_hash = collection.documents[0]["password_hash"]
            second = asyncio.run(auth_service.seed_admin_user())

        self.assertEqual(first["status"], "seeded")
        self.assertEqual(second["status"], "exists")
        self.assertFalse(second["password_updated"])
        self.assertEqual(first["username"], "opsadmin")
        self.assertEqual(len(collection.documents), 1)
        admin = collection.documents[0]
        self.assertEqual(admin["role"], "admin")
        self.assertEqual(admin["status"], "active")
        self.assertEqual(admin["password_hash"], first_hash)
        self.assertTrue(
            auth_service.verify_password("StrongPassword123", admin["password_hash"])
        )

    def test_force_seed_updates_password_when_requested(self) -> None:
        collection = FakeUsersCollection()
        with (
            patch.dict("os.environ", ADMIN_ENV, clear=True),
            patch.object(auth_service, "users_collection", return_value=collection),
        ):
            asyncio.run(auth_service.seed_admin_user())

        with (
            patch.dict(
                "os.environ",
                {"ADMIN_USERNAME": "volk", "ADMIN_PASSWORD": "NewStrongPassword123"},
                clear=True,
            ),
            patch.object(auth_service, "users_collection", return_value=collection),
        ):
            result = asyncio.run(auth_service.seed_admin_user(force=True))

        self.assertEqual(result["status"], "updated")
        self.assertTrue(result["password_updated"])
        self.assertEqual(len(collection.documents), 1)
        stored_hash = collection.documents[0]["password_hash"]
        self.assertTrue(auth_service.verify_password("NewStrongPassword123", stored_hash))
        self.assertFalse(auth_service.verify_password("StrongPassword123", stored_hash))

    def test_default_admin_username_is_volk(self) -> None:
        collection = FakeUsersCollection()
        environment = dict(ADMIN_ENV)
        environment.pop("ADMIN_USERNAME")
        with (
            patch.dict("os.environ", environment, clear=True),
            patch.object(auth_service, "users_collection", return_value=collection),
        ):
            asyncio.run(auth_service.seed_admin_user())

        self.assertEqual(collection.documents[0]["username"], "volk")


class LoginEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.collection = FakeUsersCollection()
        self.env_patcher = patch.dict("os.environ", ADMIN_ENV, clear=True)
        self.collection_patcher = patch.object(
            auth_service, "users_collection", return_value=self.collection
        )
        self.env_patcher.start()
        self.collection_patcher.start()
        self.addCleanup(self.collection_patcher.stop)
        self.addCleanup(self.env_patcher.stop)
        asyncio.run(auth_service.seed_admin_user())

    def test_volk_can_sign_in_by_username_and_email(self) -> None:
        self.collection.documents[0]["email"] = "volk@example.com"
        by_username = self.client.post(
            "/api/auth/login", json={"username": "volk", "password": "StrongPassword123"}
        )
        by_email = self.client.post(
            "/api/auth/login",
            json={"email": "volk@example.com", "password": "StrongPassword123"},
        )

        self.assertEqual(by_username.status_code, 200)
        self.assertEqual(by_email.status_code, 200)
        body = by_username.json()
        self.assertEqual(body["user"]["username"], "volk")
        self.assertEqual(body["user"]["role"], "admin")
        self.assertEqual(body["user"]["status"], "active")
        payload = auth_service.decode_session_token(body["token"])
        self.assertEqual(payload["role"], "admin")

    def test_pending_and_rejected_accounts_cannot_sign_in(self) -> None:
        self.collection.add_user(
            username="pending", email="pending@example.com", status="pending"
        )
        self.collection.add_user(
            username="rejected", email="rejected@example.com", status="rejected"
        )

        pending = self.client.post(
            "/api/auth/login",
            json={"username": "pending", "password": "Password123"},
        )
        rejected = self.client.post(
            "/api/auth/login",
            json={"username": "rejected", "password": "Password123"},
        )

        self.assertEqual(pending.status_code, 403)
        self.assertIn("pending", pending.json()["detail"])
        self.assertEqual(rejected.status_code, 403)

    def test_invalid_password_is_rejected(self) -> None:
        response = self.client.post(
            "/api/auth/login", json={"username": "volk", "password": "wrong-password"}
        )
        self.assertEqual(response.status_code, 401)


class SignupApprovalTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.collection = FakeUsersCollection()
        self.collection_patcher = patch.object(
            auth_service, "users_collection", return_value=self.collection
        )
        self.collection_patcher.start()
        self.addCleanup(self.collection_patcher.stop)

    def test_signup_is_pending_emails_admin_and_consumes_one_time_link(self) -> None:
        sender = AsyncMock(return_value={"sent": True, "id": "email-1"})
        with patch.object(auth_service, "send_approval_email", sender):
            response = self.client.post(
                "/api/auth/signup",
                json={
                    "full_name": "New Member",
                    "username": "newmember",
                    "email": "newmember@example.com",
                    "password": "Password123",
                },
            )

        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(body["user"]["status"], "pending")
        self.assertEqual(body["user"]["role"], "user")
        user = self.collection.documents[0]
        self.assertEqual(len(user["approval_token_hash"]), 64)
        self.assertNotIn("newmember", user["approval_token_hash"])

        sender.assert_awaited_once()
        email_kwargs = sender.await_args.kwargs
        self.assertEqual(email_kwargs["recipients"], [auth_service.APPROVAL_RECIPIENT])
        self.assertEqual(auth_service.APPROVAL_RECIPIENT, "belhaadam17@gmail.com")
        query = parse_qs(urlparse(email_kwargs["approve_url"]).query)
        self.assertIn("token", query)
        token = query["token"][0]
        self.assertIn(token, email_kwargs["reject_url"])

        approval = self.client.get("/api/auth/approve", params={"token": token})
        self.assertEqual(approval.status_code, 200)
        self.assertEqual(approval.json()["user"]["status"], "active")
        self.assertNotIn("approval_token_hash", user)
        self.assertNotIn("approval_token_expires_at", user)

        replay = self.client.get("/api/auth/approve", params={"token": token})
        self.assertEqual(replay.status_code, 400)

    def _signup(self, **overrides):
        payload = {
            "full_name": "New Member",
            "username": "newmember",
            "email": "newmember@example.com",
            "password": "Password123",
        }
        payload.update(overrides)
        return self.client.post("/api/auth/signup", json=payload)

    def test_signup_rejects_registered_email_with_structured_detail(self) -> None:
        self.collection.add_user(
            username="existing", email="taken@example.com", status="active"
        )

        response = self._signup(email="taken@example.com")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(
            response.json()["detail"],
            {
                "code": "signup_conflict",
                "conflicts": [{"field": "email", "status": "active"}],
                "message": "This email address is already registered.",
            },
        )
        self.assertEqual(len(self.collection.documents), 1)

    def test_signup_rejects_pending_username_case_insensitively(self) -> None:
        self.collection.add_user(
            username="PendingUser", email="pending@example.com", status="pending"
        )

        response = self._signup(username="  pendinguser  ")

        self.assertEqual(response.status_code, 409)
        detail = response.json()["detail"]
        self.assertEqual(detail["code"], "signup_conflict")
        self.assertEqual(
            detail["conflicts"], [{"field": "username", "status": "pending"}]
        )
        self.assertEqual(
            detail["message"],
            "This username is already awaiting administrator approval.",
        )
        self.assertEqual(len(self.collection.documents), 1)

    def test_signup_reports_both_conflicting_fields(self) -> None:
        self.collection.add_user(
            username="takenuser", email="taken@example.com", status="active"
        )

        response = self._signup(
            username="TakenUser", email="  TAKEN@Example.com  "
        )

        self.assertEqual(response.status_code, 409)
        detail = response.json()["detail"]
        self.assertEqual(
            detail["conflicts"],
            [
                {"field": "username", "status": "active"},
                {"field": "email", "status": "active"},
            ],
        )
        self.assertIn("username is already registered", detail["message"])
        self.assertIn("email address is already registered", detail["message"])

    def test_expired_approval_link_is_rejected(self) -> None:
        user = self.collection.add_user(
            username="expired",
            status="pending",
            approval_token_hash=auth_service._hash_token("expired-token"),
            approval_token_expires_at=datetime.now(UTC) - timedelta(minutes=1),
        )
        response = self.client.get(
            "/api/auth/approve", params={"token": "expired-token"}
        )

        self.assertEqual(response.status_code, 410)
        self.assertEqual(user["status"], "pending")


class AdminGuardTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_admin_overview_requires_authentication(self) -> None:
        app.dependency_overrides.pop(get_current_user, None)
        response = self.client.get("/api/admin/overview")
        self.assertEqual(response.status_code, 401)

    def test_admin_overview_rejects_non_admin(self) -> None:
        apply_test_auth(self, app, {**TEST_ADMIN, "role": "user"})
        response = self.client.get("/api/admin/overview")
        self.assertEqual(response.status_code, 403)

    def test_admin_overview_and_refresh_allow_admins(self) -> None:
        apply_test_auth(self, app)
        overview = {
            "status": "ready",
            "path": "/tmp/snapshot.json",
            "exists": True,
            "synced_at": None,
            "sync_version": 1,
            "generated_at": None,
            "source_file": None,
            "counts": {"classes": 0, "rooms": 0, "sessions": 0},
        }
        with (
            patch.object(
                admin_route,
                "ping_database",
                new=AsyncMock(return_value={"status": "connected", "latency_ms": 12}),
            ),
            patch.object(admin_route, "snapshot_file_status", return_value=overview),
            patch.object(
                admin_route,
                "refresh_snapshot_from_mongo",
                new=AsyncMock(return_value=overview),
            ),
            patch.object(
                admin_route, "count_pending_users", new=AsyncMock(return_value=2)
            ),
        ):
            response = self.client.get("/api/admin/overview")
            refresh = self.client.post("/api/admin/refresh")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(refresh.status_code, 200)
        self.assertEqual(response.json()["service"]["status"], "ok")
        self.assertEqual(response.json()["pending_signups"], 2)
        self.assertIn("configured", refresh.json()["gemini"])
        self.assertIn("refreshed", refresh.json()["refresh_note"].lower())

    def test_admin_refresh_returns_snapshot_cache_status(self) -> None:
        apply_test_auth(self, app)
        cache_status = {
            "status": "ready",
            "path": "/tmp/shift/schedule_snapshot.json",
            "exists": True,
            "synced_at": "2026-12-03T10:00:00+00:00",
            "sync_version": 1,
            "generated_at": "2026-12-03T10:00:00+00:00",
            "source_file": "timetable.pdf",
            "counts": {"classes": 2, "rooms": 3, "sessions": 5},
        }
        raw_snapshot = {
            "schema_version": 1,
            "sync_version": 1,
            "synced_at": "2026-12-03T10:00:00+00:00",
            "generated_at": "2026-12-03T10:00:00+00:00",
            "source_file": "timetable.pdf",
            "week_start": "2026-09-07",
            "counts": {"classes": 2, "rooms": 3, "sessions": 5},
            "catalog": {},
            "sessions": [],
        }
        with (
            patch.object(
                admin_route,
                "ping_database",
                new=AsyncMock(return_value={"status": "connected", "latency_ms": 12}),
            ),
            patch.object(admin_route, "snapshot_file_status", return_value=cache_status),
            patch.object(
                admin_route,
                "refresh_snapshot_from_mongo",
                new=AsyncMock(return_value=raw_snapshot),
            ),
            patch.object(
                admin_route, "count_pending_users", new=AsyncMock(return_value=0)
            ),
        ):
            response = self.client.post("/api/admin/refresh")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["snapshot"], cache_status)
        self.assertEqual(body["snapshot"]["status"], "ready")
        self.assertEqual(
            body["snapshot"]["synced_at"], "2026-12-03T10:00:00+00:00"
        )


if __name__ == "__main__":
    unittest.main()

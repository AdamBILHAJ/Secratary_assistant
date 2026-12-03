"""MongoDB-backed blueprint round-trip and /tmp materialization tests."""

from __future__ import annotations

import asyncio
import shutil
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from docx import Document  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import services.blueprint_service as blueprint_service  # noqa: E402
from auth_support import apply_test_auth  # noqa: E402
from main import app  # noqa: E402
from services.doc_generator import execute_word_decision  # noqa: E402


class FakeCursor:
    def __init__(self, documents):
        self._documents = [dict(item) for item in documents]

    async def to_list(self, length=None):  # noqa: ANN001
        return [dict(item) for item in self._documents]


class FakeBlueprintCollection:
    """Minimal async collection implementing the methods used by the service."""

    def __init__(self):
        self.documents: dict[str, dict] = {}

    def find(self, query, projection=None):  # noqa: ANN001
        documents = []
        for store_key, document in self.documents.items():
            if query and "_id" in query and query["_id"] != store_key:
                continue
            documents.append(document)
        return FakeCursor(documents)

    async def find_one(self, query):  # noqa: ANN001
        identifier = query.get("_id")
        document = self.documents.get(identifier)
        return dict(document) if document else None

    async def replace_one(self, query, document, upsert=False):  # noqa: ANN001
        identifier = query["_id"]
        self.documents[identifier] = dict(document)
        return SimpleNamespace(matched_count=1, upserted_id=identifier)

    async def delete_one(self, query):  # noqa: ANN001
        identifier = query.get("_id")
        existed = identifier in self.documents
        self.documents.pop(identifier, None)
        return SimpleNamespace(deleted_count=1 if existed else 0)


def _docx_bytes(text: str) -> bytes:
    document = Document()
    document.add_paragraph(text)
    buffer = BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _docx_text(content: bytes) -> str:
    document = Document(BytesIO(content))
    return "\n".join(paragraph.text for paragraph in document.paragraphs)


class BlueprintStorageTests(unittest.TestCase):
    def setUp(self) -> None:
        self._root = Path(tempfile.mkdtemp(prefix="shift-blueprint-test-", dir="/tmp"))
        self.addCleanup(shutil.rmtree, self._root, ignore_errors=True)
        self.collection = FakeBlueprintCollection()
        self._collection_patch = patch.object(
            blueprint_service, "get_collection", lambda name: self.collection
        )
        self._collection_patch.start()
        self.addCleanup(self._collection_patch.stop)
        self._list_patch = patch.object(
            blueprint_service.doc_generator, "list_blueprints", return_value=[]
        )
        self._list_patch.start()
        self.addCleanup(self._list_patch.stop)

    def test_upload_round_trip_survives_cold_start(self) -> None:
        content = _docx_bytes("ORIGINAL TEMPLATE")
        entry = asyncio.run(
            blueprint_service.save_blueprint(
                content,
                "Modele Test.docx",
                title="Modèle Test",
                description="Durable template",
            )
        )

        self.assertEqual(entry["format"], "docx")
        self.assertEqual(entry["location"], "mongodb")
        self.assertNotIn("content", entry)
        stored = self.collection.documents[entry["id"]]
        self.assertEqual(stored["content"], content)
        self.assertEqual(stored["size_bytes"], len(content))

        # A fresh process/cold start only has MongoDB; listing and loading must
        # still return the same blueprint and bytes.
        listing = asyncio.run(blueprint_service.list_stored_blueprints())
        self.assertEqual([item["id"] for item in listing], [entry["id"]])
        self.assertNotIn("content", listing[0])

        loaded = asyncio.run(blueprint_service.load_blueprint(entry["id"]))
        self.assertIsNotNone(loaded)
        assert loaded is not None
        self.assertEqual(loaded["storage"], "mongodb")
        self.assertEqual(loaded["content"], content)

    def test_materialization_uses_tmp_and_cleanup_runs_in_finally(self) -> None:
        content = _docx_bytes("ORIGINAL TEMPLATE")
        entry = asyncio.run(
            blueprint_service.save_blueprint(content, "Materialize.docx")
        )
        loaded = asyncio.run(blueprint_service.load_blueprint(entry["id"]))
        assert loaded is not None

        materialized_path: Path | None = None
        with blueprint_service.materialize_blueprint(loaded) as path:
            materialized_path = path
            self.assertTrue(path.is_file())
            self.assertTrue(str(path).startswith("/tmp/"))
            self.assertEqual(path.read_bytes(), content)

        assert materialized_path is not None
        self.assertFalse(materialized_path.exists())
        self.assertFalse(materialized_path.parent.exists())

    def test_generation_reads_materialized_bytes_and_cleans_temp_file(self) -> None:
        content = _docx_bytes("ORIGINAL TEMPLATE")
        entry = asyncio.run(
            blueprint_service.save_blueprint(content, "Generate.docx")
        )
        loaded = asyncio.run(blueprint_service.load_blueprint(entry["id"]))
        assert loaded is not None

        temp_path: Path | None = None
        with blueprint_service.materialize_blueprint(loaded) as path:
            temp_path = path
            result = execute_word_decision(
                {
                    "action": "modify_blueprint",
                    "blueprint_id": entry["id"],
                    "edits": [
                        {
                            "action": "set_paragraph",
                            "match": "ORIGINAL TEMPLATE",
                            "value": "UPDATED FROM MONGO",
                        }
                    ],
                },
                prompt="Update the stored template",
                blueprint_entry=loaded,
                blueprint_path=path,
            )

        self.assertIn("UPDATED FROM MONGO", _docx_text(result["content"]))
        self.assertEqual(result["blueprint_id"], entry["id"])
        assert temp_path is not None
        self.assertFalse(temp_path.exists())
        self.assertFalse(temp_path.parent.exists())

    def test_materialization_failure_still_removes_temporary_directory(self) -> None:
        content = _docx_bytes("ORIGINAL TEMPLATE")
        entry = asyncio.run(
            blueprint_service.save_blueprint(content, "Failure.docx")
        )
        loaded = asyncio.run(blueprint_service.load_blueprint(entry["id"]))
        assert loaded is not None

        captured: dict[str, Path] = {}

        class Boom(RuntimeError):
            pass

        with self.assertRaises(Boom):
            with blueprint_service.materialize_blueprint(loaded) as path:
                captured["path"] = path
                self.assertTrue(path.is_file())
                raise Boom("generation failed")

        self.assertFalse(captured["path"].exists())
        self.assertFalse(captured["path"].parent.exists())

    def test_delete_removes_only_mongodb_blueprint(self) -> None:
        entry = asyncio.run(
            blueprint_service.save_blueprint(
                _docx_bytes("ORIGINAL TEMPLATE"), "Delete Me.docx"
            )
        )
        self.assertTrue(asyncio.run(blueprint_service.delete_blueprint(entry["id"])))
        self.assertFalse(asyncio.run(blueprint_service.delete_blueprint(entry["id"])))
        self.assertEqual(self.collection.documents, {})


class BlueprintRouteTests(unittest.TestCase):
    """Exercise the HTTP surface used by the frontend."""

    def setUp(self) -> None:
        self.collection = FakeBlueprintCollection()
        self._collection_patch = patch.object(
            blueprint_service, "get_collection", lambda name: self.collection
        )
        self._collection_patch.start()
        self.addCleanup(self._collection_patch.stop)
        self._list_patch = patch.object(
            blueprint_service.doc_generator, "list_blueprints", return_value=[]
        )
        self._list_patch.start()
        self.addCleanup(self._list_patch.stop)
        self.client = TestClient(app)
        apply_test_auth(self, app)

    def test_post_alias_upload_list_download_delete(self) -> None:
        content = _docx_bytes("ROUTE TEMPLATE")
        response = self.client.post(
            "/api/blueprints",
            files={
                "file": (
                    "Route Template.docx",
                    content,
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                )
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        body = response.json()
        self.assertEqual(body["format"], "docx")
        self.assertEqual(body["name"], "Route Template")

        listing = self.client.get("/api/blueprints")
        self.assertEqual(listing.status_code, 200, listing.text)
        self.assertIn(
            body["id"],
            [item["id"] for item in listing.json()["blueprints"]],
        )

        download = self.client.get(f"/api/blueprints/{body['id']}/download")
        self.assertEqual(download.status_code, 200, download.text)
        self.assertEqual(download.content, content)

        deleted = self.client.delete(f"/api/blueprints/{body['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertEqual(deleted.json()["status"], "deleted")
        self.assertEqual(self.collection.documents, {})

    def test_upload_alias_path_still_works(self) -> None:
        response = self.client.post(
            "/api/blueprints/upload",
            files={"file": ("Alias.docx", _docx_bytes("ALIAS"), "application/octet-stream")},
        )
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["format"], "docx")

    def test_upload_rejects_unsupported_extension(self) -> None:
        response = self.client.post(
            "/api/blueprints",
            files={"file": ("notes.txt", b"not a blueprint", "text/plain")},
        )
        self.assertEqual(response.status_code, 400, response.text)
        self.assertIn(".docx", response.json()["detail"])
        self.assertEqual(self.collection.documents, {})


if __name__ == "__main__":
    unittest.main()

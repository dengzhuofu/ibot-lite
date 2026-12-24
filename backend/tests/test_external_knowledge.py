"""Tests for external knowledge source integration, read-only guards, credential sanitization, and RAG."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

from fastapi.testclient import TestClient


class _MockExternalRagHandler(BaseHTTPRequestHandler):
    expected_token = "secret-ext-token-2026"
    last_payload = None
    last_auth = None

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        _MockExternalRagHandler.last_payload = body
        _MockExternalRagHandler.last_auth = self.headers.get("Authorization")

        if self.headers.get("Authorization") != f"Bearer {self.expected_token}":
            self.send_response(401)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"detail":"Invalid token"}')
            return

        q = str(body.get("query") or "")
        if "empty" in q.lower():
            resp = {"results": []}
        else:
            resp = {
                "results": [
                    {
                        "document_id": "doc-001",
                        "title": "Shanghai Travel Policy",
                        "source": "HR_Travel_2026.pdf",
                        "url": "https://intranet.company.com/hr/travel",
                        "page": 3,
                        "content": "Hotel allowance in Shanghai is RMB 850 per night.",
                        "score": 0.91,
                        "metadata": {"file_id": "should-be-stripped", "dept": "HR"},
                    }
                ]
            }

        raw = json.dumps(resp).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, format, *args):
        return


class ExternalKnowledgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._server = HTTPServer(("127.0.0.1", 0), _MockExternalRagHandler)
        cls._port = cls._server.server_port
        cls._thread = threading.Thread(target=cls._server.serve_forever, daemon=True)
        cls._thread.start()

        cls._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(cls._tmpdir.name, "test_external_kb.db")
        upload_path = os.path.join(cls._tmpdir.name, "uploads")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.replace(os.sep, '/')}"
        os.environ["SECRET_KEY"] = "test-secret-key-external-kb-123456"
        os.environ["UPLOAD_DIR"] = upload_path

        from app.core.config import get_settings

        get_settings.cache_clear()

        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from app.core import database as db_mod
        import app.models  # noqa: F401

        test_engine = create_async_engine(os.environ["DATABASE_URL"], echo=False)
        db_mod.engine = test_engine
        db_mod.AsyncSessionLocal = async_sessionmaker(
            bind=test_engine,
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
        )

        async def _init_schema():
            from sqlalchemy import text

            async with test_engine.begin() as conn:
                await conn.run_sync(db_mod.Base.metadata.create_all)
                # SQLite create_all emits LOWER('email') literal for ix_users_email_lower;
                # drop it on the test SQLite DB so multi-user tests can run.
                await conn.execute(text("DROP INDEX IF EXISTS ix_users_email_lower"))

        asyncio.run(_init_schema())
        cls._engine = test_engine

        from app.main import create_app

        cls.client = TestClient(create_app())

        # Admin user (first signup)
        r_admin = cls.client.post(
            "/api/v1/auths/signup",
            json={"name": "KB Admin", "email": "admin@topform.group", "password": "Password123!"},
        )
        assert r_admin.status_code == 200, r_admin.text
        cls.admin_headers = {"Authorization": f"Bearer {r_admin.json()['token']}"}

        # Regular user
        r_user = cls.client.post(
            "/api/v1/auths/signup",
            json={"name": "Normal User", "email": "user@topform.group", "password": "Password123!"},
        )
        assert r_user.status_code == 200, r_user.text
        cls.user_id = r_user.json()["user"]["id"]
        cls.user_headers = {"Authorization": f"Bearer {r_user.json()['token']}"}

        # Activate normal user so they can access authenticated endpoints
        r_act = cls.client.patch(
            f"/api/v1/users/{cls.user_id}",
            headers=cls.admin_headers,
            json={"role": "user", "is_active": True},
        )
        assert r_act.status_code == 200, r_act.text

        cls.endpoint = f"http://127.0.0.1:{cls._port}/retrieve"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client.close()
        asyncio.run(cls._engine.dispose())
        cls._tmpdir.cleanup()
        cls._server.shutdown()
        cls._server.server_close()

    def test_01_permissions_and_validation(self) -> None:
        # Non-admin cannot create external KB via standard endpoint or admin external endpoint
        r_forbid = self.client.post(
            "/api/v1/knowledge/",
            headers=self.user_headers,
            json={"name": "Rogue Ext", "is_external": True, "external_config": {"endpoint": self.endpoint}},
        )
        self.assertEqual(r_forbid.status_code, 403)

        r_forbid2 = self.client.post(
            "/api/v1/knowledge/external/source/create",
            headers=self.user_headers,
            json={
                "name": "Rogue Ext",
                "connection": {"name": "Rogue", "provider": "custom_http", "endpoint": self.endpoint},
                "source": {"type": "endpoint", "name": "", "config": {}},
                "test_query": "hotel",
            },
        )
        self.assertEqual(r_forbid2.status_code, 403)

        # pgvector SQL identifier injection must be rejected
        r_sqli = self.client.post(
            "/api/v1/knowledge/external/source/test",
            headers=self.admin_headers,
            json={
                "connection": {
                    "name": "PG Bad",
                    "provider": "pgvector",
                    "endpoint": "postgresql://u:p@127.0.0.1:5432/db",
                },
                "source": {
                    "type": "collection",
                    "name": "docs",
                    "config": {
                        "table_name": "document_chunk; DROP TABLE users;--",
                        "collection_field": "collection_name",
                        "content_field": "text",
                        "vector_field": "vector",
                    },
                },
                "query": "test",
            },
        )
        self.assertEqual(r_sqli.status_code, 400)

        # Test query returning 0 results blocks creation
        r_empty = self.client.post(
            "/api/v1/knowledge/external/source/create",
            headers=self.admin_headers,
            json={
                "name": "Empty Result KB",
                "connection": {
                    "name": "Mock RAG",
                    "provider": "custom_http",
                    "endpoint": self.endpoint,
                    "auth_config": {"type": "bearer", "api_key": _MockExternalRagHandler.expected_token},
                },
                "source": {"type": "endpoint", "name": "hr-docs", "config": {"content_field": "content"}},
                "test_query": "empty query",
            },
        )
        self.assertEqual(r_empty.status_code, 400)

    def test_02_full_lifecycle_sanitization_readonly_and_qdrant_mock(self) -> None:
        # 1. Test source before create
        r_test = self.client.post(
            "/api/v1/knowledge/external/source/test",
            headers=self.admin_headers,
            json={
                "connection": {
                    "name": "HR External RAG",
                    "provider": "custom_http",
                    "endpoint": self.endpoint,
                    "auth_config": {"type": "bearer", "api_key": _MockExternalRagHandler.expected_token},
                },
                "source": {"type": "endpoint", "name": "hr-docs", "config": {"content_field": "content"}},
                "query": "Shanghai hotel allowance",
            },
        )
        self.assertEqual(r_test.status_code, 200, r_test.text)
        t_data = r_test.json()
        self.assertTrue(t_data["ok"])
        self.assertEqual(len(t_data["documents"]), 1)
        # External file_id must be stripped
        self.assertNotIn("file_id", t_data["metadatas"][0])
        self.assertTrue(t_data["metadatas"][0]["external"])
        self.assertEqual(t_data["metadatas"][0]["url"], "https://intranet.company.com/hr/travel")

        # 2. Create external source (try passing write grant -> must be stripped to read-only!)
        r_create = self.client.post(
            "/api/v1/knowledge/external/source/create",
            headers=self.admin_headers,
            json={
                "name": "HR Policy External",
                "description": "Connected HR policies",
                "connection": {
                    "name": "HR External RAG",
                    "provider": "custom_http",
                    "endpoint": self.endpoint,
                    "auth_config": {"type": "bearer", "api_key": _MockExternalRagHandler.expected_token},
                },
                "source": {"type": "endpoint", "name": "hr-docs", "config": {"content_field": "content"}},
                "access_grants": [
                    {"principal_type": "user", "principal_id": self.user_id, "permission": "read"},
                    {"principal_type": "user", "principal_id": self.user_id, "permission": "write"},
                ],
                "test_query": "Shanghai hotel allowance",
            },
        )
        self.assertEqual(r_create.status_code, 201, r_create.text)
        created = r_create.json()
        kb_id = created["id"]
        conn_id = created["external_info"]["connection_id"]
        self.assertTrue(created["is_external"])
        self.assertFalse(created["write_access"])
        # Write grant stripped
        self.assertTrue(all(g["permission"] == "read" for g in created["access_grants"]))

        # 3. Verify credentials are NEVER leaked in connections or knowledge responses
        r_conns = self.client.get("/api/v1/knowledge/external/connections", headers=self.admin_headers)
        self.assertEqual(r_conns.status_code, 200)
        conn_item = next(c for c in r_conns.json()["items"] if c["id"] == conn_id)
        self.assertNotIn("auth_config", conn_item)
        self.assertTrue(conn_item["auth_configured"])

        r_user_detail = self.client.get(f"/api/v1/knowledge/{kb_id}", headers=self.user_headers)
        self.assertEqual(r_user_detail.status_code, 200)
        self.assertNotIn("api_key", json.dumps(r_user_detail.json()))
        self.assertNotIn(_MockExternalRagHandler.expected_token, json.dumps(r_user_detail.json()))
        self.assertFalse(r_user_detail.json()["write_access"])

        # 4. List filtering by source=external and source=local
        r_ext_list = self.client.get("/api/v1/knowledge/?source=external", headers=self.user_headers)
        self.assertEqual(len(r_ext_list.json()), 1)
        r_loc_list = self.client.get("/api/v1/knowledge/?source=local", headers=self.user_headers)
        self.assertEqual(len(r_loc_list.json()), 0)

        # 5. All write/export operations on external KB must be rejected with 400
        self.assertEqual(
            self.client.post(f"/api/v1/knowledge/{kb_id}/directories", headers=self.admin_headers, json={"name": "dir"}).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(f"/api/v1/knowledge/{kb_id}/reset", headers=self.admin_headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get(f"/api/v1/knowledge/{kb_id}/export", headers=self.admin_headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.patch(
                f"/api/v1/knowledge/{kb_id}",
                headers=self.admin_headers,
                json={"chunk_size": 500},
            ).status_code,
            400,
        )

        # 6. Normal user with read grant can query live external KB
        r_q = self.client.post(
            f"/api/v1/knowledge/{kb_id}/query",
            headers=self.user_headers,
            json={"query": "Shanghai hotel", "top_k": 3},
        )
        self.assertEqual(r_q.status_code, 200, r_q.text)
        q_data = r_q.json()
        self.assertTrue(q_data["external"])
        self.assertEqual(len(q_data["results"]), 1)
        self.assertEqual(q_data["results"][0]["page"], 3)

        # 7. Toggle connection disabled -> query fails cleanly, stored token preserved when auth_config=None
        r_dis = self.client.patch(
            f"/api/v1/knowledge/external/connections/{conn_id}",
            headers=self.admin_headers,
            json={
                "name": "HR External RAG",
                "provider": "custom_http",
                "endpoint": self.endpoint,
                "auth_config": None,
                "config": {"timeout": 30},
                "enabled": False,
            },
        )
        self.assertEqual(r_dis.status_code, 200, r_dis.text)
        self.assertFalse(r_dis.json()["enabled"])
        self.assertTrue(r_dis.json()["auth_configured"])

        r_q_dis = self.client.post(
            f"/api/v1/knowledge/{kb_id}/query",
            headers=self.user_headers,
            json={"query": "Shanghai hotel", "top_k": 3},
        )
        self.assertEqual(r_q_dis.status_code, 400)

        # Re-enable and edit source without re-entering API key (auth_config=None)
        r_upd = self.client.patch(
            f"/api/v1/knowledge/external/source/{kb_id}",
            headers=self.admin_headers,
            json={
                "name": "HR Policy External v2",
                "description": "Updated desc",
                "connection": {
                    "name": "HR External RAG",
                    "provider": "custom_http",
                    "endpoint": self.endpoint,
                    "auth_config": None,
                    "config": {"timeout": 25},
                    "enabled": True,
                },
                "source": {"type": "endpoint", "name": "hr-docs", "config": {"content_field": "content"}},
                "test_query": "Shanghai hotel",
            },
        )
        self.assertEqual(r_upd.status_code, 200, r_upd.text)
        self.assertEqual(r_upd.json()["name"], "HR Policy External v2")

        # 8. Delete external KB automatically cleans up orphaned connection
        r_del_user = self.client.delete(f"/api/v1/knowledge/{kb_id}", headers=self.user_headers)
        self.assertEqual(r_del_user.status_code, 403)

        r_del = self.client.delete(f"/api/v1/knowledge/{kb_id}", headers=self.admin_headers)
        self.assertEqual(r_del.status_code, 200)

        r_conns_after = self.client.get("/api/v1/knowledge/external/connections", headers=self.admin_headers)
        self.assertEqual(r_conns_after.json()["total"], 0)

    def test_03_qdrant_provider_normalization(self) -> None:
        """Verify Qdrant provider adapter parses query_points and strips file_id."""
        class _FakePoint:
            def __init__(self):
                self.id = "pt-42"
                self.score = 0.87
                self.payload = {
                    "text": "Top Form Qdrant demo snippet",
                    "metadata": {"source": "travel_policy.md", "file_id": "local-collision", "page": 2},
                }

            def model_dump(self):
                return {"id": self.id, "score": self.score, "payload": self.payload}

        class _FakeResp:
            points = [_FakePoint()]

        class _FakeQdrant:
            def __init__(self, url, api_key=None, timeout=30):
                self.url = url
                self.api_key = api_key

            def query_points(self, collection_name, query, using=None, limit=5):
                assert collection_name == "topform-demo"
                assert isinstance(query, list) and len(query) > 0
                return _FakeResp()

            def close(self):
                pass

        with patch("qdrant_client.QdrantClient", _FakeQdrant):
            r = self.client.post(
                "/api/v1/knowledge/external/source/test",
                headers=self.admin_headers,
                json={
                    "connection": {
                        "name": "Demo Qdrant",
                        "provider": "qdrant",
                        "endpoint": "http://127.0.0.1:6333",
                        "auth_config": {"type": "bearer", "api_key": "ibot-extkb-demo-2026"},
                    },
                    "source": {
                        "type": "collection",
                        "name": "topform-demo",
                        "config": {
                            "content_field": "payload.text",
                            "metadata_field": "payload.metadata",
                            "document_id_field": "id",
                        },
                    },
                    "query": "hotel allowance Shanghai",
                },
            )
            self.assertEqual(r.status_code, 200, r.text)
            body = r.json()
            self.assertEqual(body["documents"][0], "Top Form Qdrant demo snippet")
            self.assertEqual(body["metadatas"][0]["source"], "travel_policy.md")
            self.assertEqual(body["metadatas"][0]["page"], 2)
            self.assertNotIn("file_id", body["metadatas"][0])


if __name__ == "__main__":
    unittest.main()

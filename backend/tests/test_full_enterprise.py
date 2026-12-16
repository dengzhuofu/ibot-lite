"""End-to-end API tests covering Phases 2 through 6 on an isolated SQLite DB."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
import unittest

from fastapi.testclient import TestClient


class FullEnterpriseApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(cls._tmpdir.name, "test_full_enterprise.db")
        upload_path = os.path.join(cls._tmpdir.name, "uploads")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.replace(os.sep, '/')}"
        os.environ["SECRET_KEY"] = "test-secret-key-full-enterprise-123456"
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
            async with test_engine.begin() as conn:
                await conn.run_sync(db_mod.Base.metadata.create_all)

        asyncio.run(_init_schema())
        cls._engine = test_engine

        from app.main import create_app

        cls.client = TestClient(create_app())

        # Bootstrap admin user
        r = cls.client.post(
            "/api/v1/auths/signup",
            json={
                "name": "Enterprise Admin",
                "email": "enterprise@topform.group",
                "password": "Password123!",
            },
        )
        assert r.status_code == 200, r.text
        cls.headers = {"Authorization": f"Bearer {r.json()['token']}"}

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client.close()
        asyncio.run(cls._engine.dispose())
        cls._tmpdir.cleanup()

    def test_01_phase2_models_chats_and_sharing(self) -> None:
        # Create connection, model group, custom model + version
        r_conn = self.client.post(
            "/api/v1/connections/",
            headers=self.headers,
            json={"name": "Local LLM", "base_url": "http://127.0.0.1:8080/v1", "api_key": "sk-test"},
        )
        self.assertEqual(r_conn.status_code, 201, r_conn.text)

        r_grp = self.client.post(
            "/api/v1/models/groups",
            headers=self.headers,
            json={"name": "Enterprise Assistants", "description": "Internal bots", "position": 1},
        )
        self.assertEqual(r_grp.status_code, 201, r_grp.text)

        r_model = self.client.post(
            "/api/v1/models/",
            headers=self.headers,
            json={
                "id": "ibot-assistant-v1",
                "name": "iBot Assistant",
                "base_model_id": "qwen-3.5",
                "group_id": r_grp.json()["id"],
                "system_prompt": "You are Top Form iBot.",
            },
        )
        self.assertEqual(r_model.status_code, 201, r_model.text)

        r_vers = self.client.get("/api/v1/models/ibot-assistant-v1/versions", headers=self.headers)
        self.assertEqual(r_vers.status_code, 200)
        self.assertEqual(len(r_vers.json()), 1)

        # Folder + Streaming completion fallback
        r_folder = self.client.post(
            "/api/v1/chats/folders",
            headers=self.headers,
            json={"name": "Work Projects"},
        )
        self.assertEqual(r_folder.status_code, 201)

        with self.client.stream(
            "POST",
            "/api/v1/chats/completions",
            headers=self.headers,
            json={"model_id": "ibot-assistant-v1", "prompt": "Hello iBot"},
        ) as resp:
            self.assertEqual(resp.status_code, 200)
            events = []
            for line in resp.iter_lines():
                if line.startswith("data: "):
                    events.append(json.loads(line[6:]))

        meta_ev = next(e for e in events if e["type"] == "meta")
        chat_id = meta_ev["chat_id"]
        assistant_msg_id = meta_ev["assistant_message_id"]
        self.assertIsNotNone(chat_id)
        self.assertTrue(any(e["type"] == "done" for e in events))

        # Share & Feedback
        r_share = self.client.post(f"/api/v1/chats/{chat_id}/share", headers=self.headers)
        self.assertEqual(r_share.status_code, 200)
        share_id = r_share.json()["share_id"]

        r_pub = self.client.get(f"/api/v1/chats/shared/{share_id}")
        self.assertEqual(r_pub.status_code, 200)
        self.assertEqual(len(r_pub.json()["messages"]), 2)

        r_fb = self.client.post(
            f"/api/v1/chats/{chat_id}/messages/{assistant_msg_id}/feedback",
            headers=self.headers,
            json={"feedback": 1},
        )
        self.assertEqual(r_fb.status_code, 200)
        self.assertEqual(r_fb.json()["feedback"], 1)

    def test_02_phase3_files_and_knowledge_rag(self) -> None:
        r_backends = self.client.get("/api/v1/knowledge/vector-backends", headers=self.headers)
        self.assertEqual(r_backends.status_code, 200)
        self.assertEqual(r_backends.json()["backends"], ["pgvector", "chroma", "milvus", "qdrant"])

        r_up = self.client.post(
            "/api/v1/files/upload",
            headers=self.headers,
            files={
                "file": (
                    "policy.md",
                    b"# Top Form Quality Policy\nEvery garment batch must pass AQL 2.5 inspection before shipment.",
                    "text/markdown",
                )
            },
        )
        self.assertEqual(r_up.status_code, 201, r_up.text)
        file_id = r_up.json()["id"]
        self.assertTrue(r_up.json()["has_text"])

        r_kb = self.client.post(
            "/api/v1/knowledge/",
            headers=self.headers,
            json={"name": "QA Handbook", "vector_db": "pgvector"},
        )
        self.assertEqual(r_kb.status_code, 201, r_kb.text)
        kb_id = r_kb.json()["id"]

        r_dir = self.client.post(
            f"/api/v1/knowledge/{kb_id}/directories",
            headers=self.headers,
            json={"name": "SOPs"},
        )
        self.assertEqual(r_dir.status_code, 201)

        r_attach = self.client.post(
            f"/api/v1/knowledge/{kb_id}/files",
            headers=self.headers,
            json={"file_id": file_id, "directory_id": r_dir.json()["id"]},
        )
        self.assertEqual(r_attach.status_code, 200, r_attach.text)
        self.assertEqual(r_attach.json()["status"], "indexed")
        self.assertGreaterEqual(r_attach.json()["chunk_count"], 1)

        r_query = self.client.post(
            f"/api/v1/knowledge/{kb_id}/query",
            headers=self.headers,
            json={"query": "AQL 2.5 inspection", "top_k": 3},
        )
        self.assertEqual(r_query.status_code, 200)
        self.assertGreaterEqual(len(r_query.json()["results"]), 1)
        self.assertIn("AQL 2.5", r_query.json()["results"][0]["content"])

    def test_03_phase4_mcp_tools_functions_skills_prompts_memories(self) -> None:
        r_mcp = self.client.post(
            "/api/v1/extensions/mcp",
            headers=self.headers,
            json={"name": "SQL Server MCP", "url": "http://127.0.0.1:8100/mcp"},
        )
        self.assertEqual(r_mcp.status_code, 201)

        tool_code = (
            "class Tools:\n"
            "    def multiply(self, a: int, b: int) -> int:\n"
            "        '''Multiply two numbers.'''\n"
            "        return a * b\n"
        )
        r_tool = self.client.post(
            "/api/v1/extensions/tools",
            headers=self.headers,
            json={"name": "Math Helper", "code": tool_code},
        )
        self.assertEqual(r_tool.status_code, 201, r_tool.text)
        tool_id = r_tool.json()["id"]

        r_exec = self.client.post(
            f"/api/v1/extensions/tools/{tool_id}/execute",
            headers=self.headers,
            json={"method": "multiply", "arguments": {"a": 6, "b": 7}},
        )
        self.assertEqual(r_exec.status_code, 200)
        self.assertEqual(r_exec.json()["output"], 42)

        r_fn = self.client.post(
            "/api/v1/extensions/functions",
            headers=self.headers,
            json={"name": "Audit Filter", "func_type": "filter", "code": "def inlet(body): return body"},
        )
        self.assertEqual(r_fn.status_code, 201)

        r_sk = self.client.post(
            "/api/v1/extensions/skills",
            headers=self.headers,
            json={"name": "TechPack Translator", "command": "techpack", "content": "Translate garment BOM."},
        )
        self.assertEqual(r_sk.status_code, 201)

        r_pr = self.client.post(
            "/api/v1/extensions/prompts",
            headers=self.headers,
            json={"command": "summarize", "title": "Executive Summary", "content": "Summarize in 3 bullets."},
        )
        self.assertEqual(r_pr.status_code, 201)

        r_mem = self.client.post(
            "/api/v1/extensions/memories",
            headers=self.headers,
            json={"content": "User prefers concise Chinese bullet points."},
        )
        self.assertEqual(r_mem.status_code, 201)

        r_sub = self.client.post(
            "/api/v1/extensions/subagents/run",
            headers=self.headers,
            json={"role": "QA Reviewer", "task": "Check status"},
        )
        self.assertEqual(r_sub.status_code, 200)
        self.assertEqual(r_sub.json()["role"], "QA Reviewer")

    def test_04_phase5_channels_notes_calendar_automations_notifications(self) -> None:
        r_chs = self.client.get("/api/v1/channels/", headers=self.headers)
        self.assertEqual(r_chs.status_code, 200)
        ch_id = r_chs.json()[0]["id"]

        r_msg = self.client.post(
            f"/api/v1/channels/{ch_id}/messages",
            headers=self.headers,
            json={"content": "@ibot please summarize today's tasks"},
        )
        self.assertEqual(r_msg.status_code, 201, r_msg.text)
        self.assertIsNotNone(r_msg.json()["ai_reply"])
        msg_id = r_msg.json()["message"]["id"]

        r_react = self.client.post(
            f"/api/v1/channels/{ch_id}/messages/{msg_id}/react",
            headers=self.headers,
            json={"emoji": "👍"},
        )
        self.assertEqual(r_react.status_code, 200)
        self.assertIn("👍", r_react.json()["reactions"])

        r_note = self.client.post(
            "/api/v1/notes/",
            headers=self.headers,
            json={"title": "Sprint Plan", "content": "- Ship Phase 6", "pinned": True},
        )
        self.assertEqual(r_note.status_code, 201)

        r_ev = self.client.post(
            "/api/v1/calendars/events",
            headers=self.headers,
            json={"title": "Weekly Sync", "start_at": 1765780000, "end_at": 1765783600},
        )
        self.assertEqual(r_ev.status_code, 201)

        r_auto = self.client.post(
            "/api/v1/automations/",
            headers=self.headers,
            json={
                "name": "Morning Digest",
                "cron_expr": "0 9 * * 1-5",
                "prompt": "Generate morning digest",
                "notify_channel_id": ch_id,
            },
        )
        self.assertEqual(r_auto.status_code, 201)
        auto_id = r_auto.json()["id"]

        r_run = self.client.post(f"/api/v1/automations/{auto_id}/run", headers=self.headers)
        self.assertEqual(r_run.status_code, 200, r_run.text)
        self.assertEqual(r_run.json()["status"], "success")

        r_notif = self.client.get("/api/v1/notifications/", headers=self.headers)
        self.assertEqual(r_notif.status_code, 200)
        self.assertGreaterEqual(r_notif.json()["unread_count"], 1)

    def test_05_phase6_analytics_and_system_settings(self) -> None:
        r_ana = self.client.get("/api/v1/analytics/overview", headers=self.headers)
        self.assertEqual(r_ana.status_code, 200, r_ana.text)
        data = r_ana.json()
        self.assertGreaterEqual(data["summary"]["total_users"], 1)
        self.assertEqual(len(data["daily_trend"]), 14)

        r_set_get = self.client.get("/api/v1/settings/", headers=self.headers)
        self.assertEqual(r_set_get.status_code, 200)
        self.assertIn("rag_settings", r_set_get.json())
        self.assertIn("web_search_settings", r_set_get.json())
        self.assertIn("smtp_settings", r_set_get.json())
        self.assertIn("langfuse_settings", r_set_get.json())

        r_ws = self.client.put(
            "/api/v1/settings/web_search_settings",
            headers=self.headers,
            json={"engine": "searxng", "searxng_url": "http://127.0.0.1:8888", "max_results": 8},
        )
        self.assertEqual(r_ws.status_code, 200)
        self.assertEqual(r_ws.json()["engine"], "searxng")


if __name__ == "__main__":
    unittest.main()

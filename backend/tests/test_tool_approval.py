"""End-to-end tests for human-in-the-loop MCP/tool call approval flow."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
import threading
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient


class ToolApprovalFlowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(cls._tmpdir.name, "test_tool_approval.db")
        upload_path = os.path.join(cls._tmpdir.name, "uploads")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.replace(os.sep, '/')}"
        os.environ["SECRET_KEY"] = "test-secret-key-tool-approval-123456"
        os.environ["UPLOAD_DIR"] = upload_path

        from app.core.config import get_settings

        get_settings.cache_clear()

        from sqlalchemy import text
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
                await conn.execute(text("DROP INDEX IF EXISTS ix_users_email_lower"))

        asyncio.run(_init_schema())
        cls._engine = test_engine

        from app.main import create_app

        cls.client = TestClient(create_app())

        # Admin user
        r_admin = cls.client.post(
            "/api/v1/auths/signup",
            json={"name": "Admin", "email": "admin@topform.group", "password": "Password123!"},
        )
        assert r_admin.status_code == 200, r_admin.text
        cls.admin_headers = {"Authorization": f"Bearer {r_admin.json()['token']}"}

        # Second user (to test 403 cross-user approval guard)
        r_other = cls.client.post(
            "/api/v1/auths/signup",
            json={"name": "Other", "email": "other@topform.group", "password": "Password123!"},
        )
        assert r_other.status_code == 200, r_other.text
        other_id = r_other.json()["user"]["id"]
        cls.other_headers = {"Authorization": f"Bearer {r_other.json()['token']}"}
        cls.client.patch(
            f"/api/v1/users/{other_id}",
            headers=cls.admin_headers,
            json={"role": "user", "is_active": True},
        )

        # Register an MCP server with require_approval=True and 2 mock tools
        with patch(
            "app.routers.extensions.discover_mcp_tools",
            return_value=[
                {"name": "delete_order", "description": "Delete an ERP order", "inputSchema": {"type": "object"}},
                {"name": "notify_team", "description": "Notify team", "inputSchema": {"type": "object"}},
            ],
        ):
            r_mcp = cls.client.post(
                "/api/v1/extensions/mcp",
                headers=cls.admin_headers,
                json={
                    "name": "ERP",
                    "url": "http://127.0.0.1:9999/mcp",
                    "auth_type": "none",
                    "require_approval": True,
                },
            )
            assert r_mcp.status_code == 201, r_mcp.text
            cls.mcp_id = r_mcp.json()["id"]

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client.close()
        asyncio.run(cls._engine.dispose())
        cls._tmpdir.cleanup()

    def _run_chat_with_approval(self, action: str, two_calls: bool = False):
        """Stream a chat completion that triggers MCP tool call(s) and resolve approval concurrently."""
        safe_fn_1 = f"mcp_{self.mcp_id[:6]}_delete_order"
        safe_fn_2 = f"mcp_{self.mcp_id[:6]}_notify_team"
        step_counter = {"n": 0}
        invoked_tools: list[str] = []

        async def _fake_stream(conn, upstream_model, messages, params=None, tools=None):
            step_counter["n"] += 1
            if step_counter["n"] == 1:
                calls = [
                    {
                        "index": 0,
                        "id": "call_1",
                        "function": {"name": safe_fn_1, "arguments": '{"order_id":"ORD-100"}'},
                    }
                ]
                if two_calls:
                    calls.append(
                        {
                            "index": 1,
                            "id": "call_2",
                            "function": {"name": safe_fn_2, "arguments": '{"channel":"ops"}'},
                        }
                    )
                yield {"type": "tool_calls", "tool_calls": calls}
                yield {"type": "done"}
            else:
                last_tool_msg = next((m["content"] for m in reversed(messages) if m.get("role") == "tool"), "")
                yield {"type": "delta", "content": f"Final reply saw: {last_tool_msg}"}
                yield {"type": "done"}

        async def _fake_invoke(url, tool_name, arguments, auth_token="", extra_headers=None):
            invoked_tools.append(tool_name)
            return {"ok": True, "tool": tool_name, "args": arguments}

        events: list[dict] = []
        forbidden_status = {"code": None}

        with (
            patch("app.routers.chats.stream_openai_completion", side_effect=_fake_stream),
            patch("app.routers.chats.invoke_mcp_tool", side_effect=_fake_invoke),
        ):
            with self.client.stream(
                "POST",
                "/api/v1/chats/completions",
                headers=self.admin_headers,
                json={
                    "model_id": "test-model",
                    "prompt": "Delete order ORD-100",
                    "mcp_server_ids": [self.mcp_id],
                    "temporary": True,
                },
            ) as resp:
                self.assertEqual(resp.status_code, 200)
                for line in resp.iter_lines():
                    if not line or not line.startswith("data: "):
                        continue
                    ev = json.loads(line[6:])
                    events.append(ev)
                    if ev.get("type") == "tool_call" and ev["tool_call"].get("status") == "requires_approval":
                        apr_id = ev["tool_call"]["approval_id"]

                        def _resolve(aid=apr_id):
                            # Other user must be forbidden
                            r_forb = self.client.post(
                                f"/api/v1/chats/tool-approvals/{aid}",
                                headers=self.other_headers,
                                json={"action": "approve"},
                            )
                            forbidden_status["code"] = r_forb.status_code
                            # Owner resolves
                            r_ok = self.client.post(
                                f"/api/v1/chats/tool-approvals/{aid}",
                                headers=self.admin_headers,
                                json={"action": action},
                            )
                            assert r_ok.status_code == 200, r_ok.text

                        threading.Thread(target=_resolve, daemon=True).start()

        return events, invoked_tools, forbidden_status["code"]

    def test_01_approve_executes_mcp_tool(self) -> None:
        events, invoked, forb_code = self._run_chat_with_approval("approve")
        self.assertEqual(forb_code, 403)
        self.assertEqual(invoked, ["delete_order"])
        statuses = [e["tool_call"]["status"] for e in events if e.get("type") == "tool_call"]
        self.assertIn("requires_approval", statuses)
        self.assertIn("running", statuses)
        self.assertIn("done", statuses)

    def test_02_reject_skips_mcp_tool(self) -> None:
        events, invoked, forb_code = self._run_chat_with_approval("reject")
        self.assertEqual(forb_code, 403)
        self.assertEqual(invoked, [])  # MCP tool must NOT be called!
        statuses = [e["tool_call"]["status"] for e in events if e.get("type") == "tool_call"]
        self.assertIn("requires_approval", statuses)
        self.assertIn("rejected", statuses)
        deltas = "".join(e.get("content", "") for e in events if e.get("type") == "delta")
        self.assertIn("rejected by user", deltas)

    def test_03_approve_all_skips_second_prompt(self) -> None:
        events, invoked, _ = self._run_chat_with_approval("approve_all", two_calls=True)
        self.assertEqual(invoked, ["delete_order", "notify_team"])
        approval_events = [
            e for e in events if e.get("type") == "tool_call" and e["tool_call"].get("status") == "requires_approval"
        ]
        # Only the first tool requested approval; second ran automatically
        self.assertEqual(len(approval_events), 1)


if __name__ == "__main__":
    unittest.main()

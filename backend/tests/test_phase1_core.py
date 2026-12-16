"""Phase 1 end-to-end API smoke tests using an isolated in-memory SQLite database."""

from __future__ import annotations

import os
import tempfile
import unittest

import pyotp
from fastapi.testclient import TestClient


class Phase1ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(cls._tmpdir.name, "test_ibot_lite.db")
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.replace(os.sep, '/')}"
        os.environ["SECRET_KEY"] = "test-secret-key-for-unit-tests-only-123456"
        os.environ["SSO_ENABLED"] = "true"
        os.environ["SSO_BASE_URL"] = "https://sso.topformbras.com"
        os.environ["SSO_APP_ORIGIN"] = "http://localhost:5174"

        from app.core.config import get_settings

        get_settings.cache_clear()

        import asyncio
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

    @classmethod
    def tearDownClass(cls) -> None:
        cls.client.close()
        import asyncio

        asyncio.run(cls._engine.dispose())
        cls._tmpdir.cleanup()

    def test_01_health_and_config(self) -> None:
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")
        self.assertEqual(r.json()["web_search_engines"], ["tavily", "searxng"])

        cfg = self.client.get("/api/config")
        self.assertEqual(cfg.status_code, 200)
        data = cfg.json()
        self.assertEqual(data["name"], "iBot")
        self.assertTrue(data["onboarding"])
        self.assertIn("pgvector", data["features"]["vector_dbs"])
        self.assertIn("chroma", data["features"]["vector_dbs"])
        self.assertIn("milvus", data["features"]["vector_dbs"])
        self.assertIn("qdrant", data["features"]["vector_dbs"])
        self.assertTrue(data["features"]["channels"])
        self.assertTrue(data["features"]["notes"])
        self.assertTrue(data["features"]["calendar"])

    def test_02_signup_signin_mfa_rbac_terms_and_logs(self) -> None:
        # First user becomes admin
        r_admin = self.client.post(
            "/api/v1/auths/signup",
            json={
                "name": "Admin User",
                "email": "admin@topform.group",
                "password": "Password123!",
            },
        )
        self.assertEqual(r_admin.status_code, 200, r_admin.text)
        admin_token = r_admin.json()["token"]
        self.assertEqual(r_admin.json()["user"]["role"], "admin")
        headers = {"Authorization": f"Bearer {admin_token}"}

        # SSO status check
        r_sso = self.client.get("/api/v1/auths/sso/status")
        self.assertEqual(r_sso.status_code, 200)
        self.assertTrue(r_sso.json()["enabled"])

        # Create group
        r_grp = self.client.post(
            "/api/v1/groups/",
            headers=headers,
            json={
                "name": "Engineering",
                "description": "Core engineering group",
                "permissions": {"workspace": {"knowledge": True}},
            },
        )
        self.assertEqual(r_grp.status_code, 201, r_grp.text)

        # Update and accept AI terms
        r_terms = self.client.put(
            "/api/v1/terms/",
            headers=headers,
            json={
                "enabled": True,
                "version": "2.0",
                "title_zh": "iBot 企业使用条款",
                "title_en": "iBot Enterprise Terms",
                "content_zh": "请遵守企业安全规范。",
                "content_en": "Please follow corporate security policy.",
            },
        )
        self.assertEqual(r_terms.status_code, 200)

        r_accept = self.client.post("/api/v1/terms/accept", headers=headers)
        self.assertEqual(r_accept.status_code, 200)
        self.assertEqual(r_accept.json()["version"], "2.0")

        # Setup & enable MFA, then test MFA login challenge
        r_setup = self.client.post("/api/v1/auths/mfa/setup", headers=headers)
        self.assertEqual(r_setup.status_code, 200)
        secret = r_setup.json()["secret"]
        code = pyotp.TOTP(secret).now()

        r_en = self.client.post("/api/v1/auths/mfa/enable", headers=headers, json={"code": code})
        self.assertEqual(r_en.status_code, 200)

        r_signin = self.client.post(
            "/api/v1/auths/signin",
            json={"email": "admin@topform.group", "password": "Password123!"},
        )
        self.assertEqual(r_signin.status_code, 200)
        self.assertTrue(r_signin.json()["mfa_required"])
        mfa_token = r_signin.json()["mfa_token"]

        r_verify = self.client.post(
            "/api/v1/auths/mfa/challenge",
            json={"mfa_token": mfa_token, "code": pyotp.TOTP(secret).now()},
        )
        self.assertEqual(r_verify.status_code, 200)
        self.assertIsNotNone(r_verify.json()["token"])

        # Audit logs populated
        r_login_logs = self.client.get("/api/v1/logs/login", headers=headers)
        self.assertEqual(r_login_logs.status_code, 200)
        self.assertGreaterEqual(len(r_login_logs.json()), 2)

        r_op_logs = self.client.get("/api/v1/logs/operations", headers=headers)
        self.assertEqual(r_op_logs.status_code, 200)
        self.assertGreaterEqual(len(r_op_logs.json()), 3)


if __name__ == "__main__":
    unittest.main()

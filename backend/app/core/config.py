"""Application settings loaded from environment variables and .env file."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Core app
    app_name: str = "iBot"
    app_version: str = "0.1.0-lite"
    app_env: str = "development"
    host: str = "0.0.0.0"
    port: int = 8091

    # Database
    database_url: str = "postgresql+psycopg://openwebui:openwebui@127.0.0.1:5432/ibot_lite"
    database_pool_size: int = 10
    database_max_overflow: int = 5

    # Redis
    redis_url: str = ""

    # Security & JWT
    secret_key: str = "ibot-lite-dev-secret-change-in-prod"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 480
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cors_origins: str = "http://localhost:5174,http://127.0.0.1:5174,http://localhost:8091"

    # Auth policy
    enable_signup: bool = True
    enable_login_form: bool = True
    default_user_role: str = "pending"

    # Topform Central SSO v2.0
    sso_enabled: bool = True
    sso_base_url: str = "https://sso.topformbras.com"
    sso_app_origin: str = "http://localhost:5174"
    sso_callback_path: str = "/api/v1/auths/sso/callback"
    sso_allowed_domains: str = "topform.group"
    sso_denied_emails: str = ""
    sso_role_map: str = ""
    sso_sync_roles: bool = False
    sso_strict_whitelist: bool = False
    sso_default_role: str = "pending"
    sso_timeout: float = 5.0

    # Vector DB & Web Search (Phase 3 ready)
    vector_db: Literal["pgvector", "chroma", "milvus", "qdrant"] = "pgvector"
    embedding_dim: int = 384
    web_search_engine: Literal["tavily", "searxng"] = "tavily"
    tavily_api_key: str = ""
    searxng_url: str = ""

    # Storage
    upload_dir: str = str((BACKEND_ROOT.parent / "data" / "uploads").resolve())

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()

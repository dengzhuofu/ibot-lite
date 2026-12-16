"""MCP servers, Python tools/functions, skills, prompts, versions, and user memories ORM models."""

from __future__ import annotations

from sqlalchemy import BigInteger, Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.auth import JsonType
from app.models.base import epoch_now, new_id


class McpServer(Base):
    """Configured MCP server connection (Streamable HTTP / SSE)."""

    __tablename__ = "mcp_servers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    transport: Mapped[str] = mapped_column(String(32), nullable=False, default="streamable_http")
    auth_type: Mapped[str] = mapped_column(String(32), nullable=False, default="bearer")
    auth_token: Mapped[str] = mapped_column(Text, nullable=False, default="")
    headers: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    require_approval: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    cached_tools: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_by: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ToolRecord(Base):
    """Inline Python tool callable by LLMs."""

    __tablename__ = "tools"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    code: Mapped[str] = mapped_column(Text, nullable=False, default="")
    specs: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    valves: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class FunctionRecord(Base):
    """Inline Python filter / action / pipe extension."""

    __tablename__ = "functions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    func_type: Mapped[str] = mapped_column(String(32), nullable=False, default="filter")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    code: Mapped[str] = mapped_column(Text, nullable=False, default="")
    valves: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_global: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class SkillRecord(Base):
    """Reusable enterprise skill package invoked via / or model attachment."""

    __tablename__ = "skills"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    command: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    attachments: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class PromptRecord(Base):
    """Slash-command prompt template with active state, tags, localization, and versioning."""

    __tablename__ = "prompts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    command: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    variables: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    tags: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ResourceVersion(Base):
    """Immutable version history snapshot for prompts, skills, and tools."""

    __tablename__ = "resource_versions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    resource_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    resource_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    version_num: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    snapshot: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    commit_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class MemoryRecord(Base):
    """Per-user long-term memory entry injected into conversations."""

    __tablename__ = "memories"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    content: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False, default="general")
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)

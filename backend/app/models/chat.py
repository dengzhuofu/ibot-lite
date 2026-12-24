"""Model gateway connections, custom models, model groups, chats, folders, and sharing ORM models."""

from __future__ import annotations

from sqlalchemy import (
    BigInteger,
    Boolean,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.auth import JsonType
from app.models.base import epoch_now, new_id


class ModelConnection(Base):
    """OpenAI-compatible upstream provider connection (Azure, OpenAI, vLLM, LiteLLM, Ollama /v1)."""

    __tablename__ = "model_connections"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    base_url: Mapped[str] = mapped_column(Text, nullable=False)
    api_key: Mapped[str] = mapped_column(Text, nullable=False, default="")
    provider_type: Mapped[str] = mapped_column(String(32), nullable=False, default="openai")
    extra_headers: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    config: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    cached_models: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ModelGroup(Base):
    """Enterprise model category group (e.g. Reasoning, Coding, Internal Agents)."""

    __tablename__ = "model_groups"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ModelRecord(Base):
    """Custom assistant / governed model entry with prompt, parameters, and attached capabilities."""

    __tablename__ = "models"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    base_model_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    connection_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("model_connections.id", ondelete="SET NULL"),
        nullable=True,
    )
    group_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("model_groups.id", ondelete="SET NULL"),
        nullable=True,
    )
    user_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    system_prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    params: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    capabilities: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    knowledge_ids: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    tool_ids: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    skill_ids: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    mcp_server_ids: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    profile_image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_pinned: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ModelVersion(Base):
    """Immutable version snapshot for governed model edits."""

    __tablename__ = "model_versions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    model_id: Mapped[str] = mapped_column(
        String(128),
        ForeignKey("models.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version_num: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    snapshot: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    commit_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class Folder(Base):
    """User chat organization folder supporting nested hierarchy."""

    __tablename__ = "folders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    parent_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("folders.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_expanded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class Chat(Base):
    """Conversation header record."""

    __tablename__ = "chats"
    __table_args__ = (
        Index("ix_chats_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    folder_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("folders.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="New Chat")
    model_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    pinned: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    tags: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    meta: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    share_id: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ChatMessage(Base):
    """Tree-structured chat message supporting branches, reasoning, tools, sources, and token usage."""

    __tablename__ = "chat_messages"
    __table_args__ = (
        Index("ix_chat_messages_chat_created", "chat_id", "created_at"),
        Index("ix_chat_messages_chat_parent", "chat_id", "parent_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    chat_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("chats.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False)  # system | user | assistant | tool
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    reasoning: Mapped[str | None] = mapped_column(Text, nullable=True)
    model_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    attachments: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    tool_calls: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    status_history: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    sources: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    usage: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    feedback: Mapped[int | None] = mapped_column(Integer, nullable=True)  # 1 | -1 | None
    done: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class SharedChat(Base):
    """Read-only shared snapshot of a conversation."""

    __tablename__ = "shared_chats"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    chat_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("chats.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    snapshot: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class ModelUsageLog(Base):
    """Lightweight metering log for every model/Agent invocation (saved, temporary, channel, API).

    Stores zero prompt or response text so temporary chats remain private while still
    powering call-count and token analytics per model/Agent and per user.
    """

    __tablename__ = "model_usage_logs"
    __table_args__ = (
        Index("ix_model_usage_logs_created_at", "created_at"),
        Index("ix_model_usage_logs_model_created", "model_id", "created_at"),
        Index("ix_model_usage_logs_user_created", "user_id", "created_at"),
        Index("ix_model_usage_logs_source_created", "source", "created_at"),
        Index("ix_model_usage_logs_message_id", "message_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    model_id: Mapped[str] = mapped_column(String(128), nullable=False)
    base_model_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    chat_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    message_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="chat")
    input_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    output_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    total_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    has_usage: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)

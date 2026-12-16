"""Authentication, RBAC, group, session, and system config ORM models."""

from __future__ import annotations

from sqlalchemy import (
    BigInteger,
    Boolean,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import JSON

from app.core.database import Base
from app.models.base import epoch_now, new_id

# Use JSONB on PostgreSQL and JSON fallback on SQLite
JsonType = JSON().with_variant(JSONB(), "postgresql")


class SystemConfig(Base):
    """Key-value enterprise configuration store."""

    __tablename__ = "system_config"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class User(Base):
    """Core user identity table (RBAC role: admin | user | pending)."""

    __tablename__ = "users"
    __table_args__ = (
        Index("ix_users_email_lower", func.lower("email"), unique=True),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    auth_source: Mapped[str] = mapped_column(String(32), nullable=False, default="local")
    oauth_sub: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    profile_image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    api_key: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True, index=True)
    settings: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    info: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    mfa_secret: Mapped[str | None] = mapped_column(String(128), nullable=True)
    terms_accepted_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    terms_accepted_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    last_active_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class AuthCredential(Base):
    """Local password credential separated from the user profile."""

    __tablename__ = "auth_credentials"

    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class AuthSession(Base):
    """Tracked login sessions for multi-device revocation and auditing."""

    __tablename__ = "auth_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_jti: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    auth_method: Mapped[str] = mapped_column(String(32), nullable=False, default="local")
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    expires_at: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    last_used_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class UserGroup(Base):
    """Enterprise organizational group carrying shared permissions."""

    __tablename__ = "user_groups"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    parent_group_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("user_groups.id", ondelete="SET NULL"),
        nullable=True,
    )
    permissions: Mapped[dict] = mapped_column(JsonType, nullable=False, default=dict)
    created_by: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class GroupMember(Base):
    """Many-to-many membership between users and groups."""

    __tablename__ = "group_members"
    __table_args__ = (
        UniqueConstraint("group_id", "user_id", name="uq_group_member_pair"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    group_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("user_groups.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class AccessGrant(Base):
    """Polymorphic resource ACL for models, knowledge bases, tools, channels, etc."""

    __tablename__ = "access_grants"
    __table_args__ = (
        UniqueConstraint(
            "resource_type",
            "resource_id",
            "principal_type",
            "principal_id",
            "permission",
            name="uq_access_grant_entry",
        ),
        Index("ix_access_grants_resource", "resource_type", "resource_id"),
        Index("ix_access_grants_principal", "principal_type", "principal_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str] = mapped_column(String(64), nullable=False)
    principal_type: Mapped[str] = mapped_column(String(32), nullable=False)  # user | group | all
    principal_id: Mapped[str] = mapped_column(String(64), nullable=False)  # uuid or '*'
    permission: Mapped[str] = mapped_column(String(32), nullable=False)  # read | write
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)

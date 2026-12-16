"""Enterprise embedded Web Apps, Web App Groups, and per-user sidebar preference ORM models."""

from __future__ import annotations

from sqlalchemy import BigInteger, Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.auth import JsonType
from app.models.base import epoch_now, new_id


class WebAppGroup(Base):
    """Server-side APP group with sharing & visibility grants."""

    __tablename__ = "web_app_groups"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class WebApp(Base):
    """Embedded enterprise Web APP with sidebar pinning, active state, and access grants."""

    __tablename__ = "web_apps"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    group_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("web_app_groups.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    icon_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    show_in_sidebar: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    access_grants: Mapped[list] = mapped_column(JsonType, nullable=False, default=list)
    created_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)


class WebAppSidebarPref(Base):
    """Per-user visibility toggle for an embedded APP in the left sidebar."""

    __tablename__ = "web_app_sidebar_prefs"

    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    app_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("web_apps.id", ondelete="CASCADE"), primary_key=True
    )
    in_sidebar: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    updated_at: Mapped[int] = mapped_column(BigInteger, nullable=False, default=epoch_now)

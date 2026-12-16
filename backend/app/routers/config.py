"""Public bootstrap configuration endpoint consumed by the React frontend."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.models.auth import SystemConfig, User
from app.routers.settings import get_system_settings_defaults

router = APIRouter()

DEFAULT_AI_TERMS = {
    "enabled": False,
    "version": "1.0",
    "title_zh": "iBot 企业人工智能使用须知",
    "title_en": "iBot Enterprise AI Usage Terms",
    "content_zh": (
        "欢迎使用 Top Form Group 企业智能助手 iBot。\n\n"
        "1. 数据保密：请勿在未获授权的外部模型中输入受限商业机密或个人敏感数据。\n"
        "2. 合规审查：AI 生成结果仅供参考，正式业务决策与对外交付前请完成人工复核。\n"
        "3. 审计留痕：为满足企业安全合规要求，系统将记录登录及关键管理操作日志。"
    ),
    "content_en": (
        "Welcome to iBot, Top Form Group's enterprise AI assistant.\n\n"
        "1. Confidentiality: Do not submit restricted trade secrets or sensitive personal data to unauthorized external models.\n"
        "2. Human Review: AI-generated outputs are for reference only; verify before business decisions or external delivery.\n"
        "3. Audit Trail: Authentication events and key administrative operations are logged for corporate compliance."
    ),
}


async def get_config_value(db: AsyncSession, key: str, default: dict) -> dict:
    res = await db.execute(select(SystemConfig).where(SystemConfig.key == key))
    row = res.scalar_one_or_none()
    if row and isinstance(row.value, dict):
        return {**default, **row.value}
    return dict(default)


@router.get("/config")
async def get_public_config(db: AsyncSession = Depends(get_db)):
    settings = get_settings()
    defaults = get_system_settings_defaults()
    user_count = (await db.execute(select(func.count(User.id)))).scalar_one() or 0

    ai_terms = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    general = await get_config_value(db, "general_settings", defaults["general_settings"])
    auth_cfg = await get_config_value(db, "auth_settings", defaults["auth_settings"])
    iface = await get_config_value(db, "interface_settings", defaults["interface_settings"])
    web_cfg = await get_config_value(db, "web_search_settings", defaults["web_search_settings"])
    smtp_cfg = await get_config_value(db, "smtp_settings", defaults["smtp_settings"])
    models_def = await get_config_value(db, "models_defaults", defaults["models_defaults"])
    integ_cfg = await get_config_value(db, "integrations_settings", defaults["integrations_settings"])

    return {
        "name": settings.app_name,
        "version": settings.app_version,
        "onboarding": user_count == 0,
        "features": {
            "enable_sso": bool(auth_cfg.get("oauth_enabled", settings.sso_enabled)),
            "enable_signup": bool(auth_cfg.get("enable_signup", settings.enable_signup)) or user_count == 0,
            "enable_login_form": bool(auth_cfg.get("enable_login_form", settings.enable_login_form)),
            "enable_api_keys": bool(auth_cfg.get("enable_api_keys", True)),
            "require_mfa": bool(auth_cfg.get("require_mfa", False)),
            "channels": bool(general.get("enable_channels", True)),
            "notes": bool(general.get("enable_notes", True)),
            "calendar": bool(general.get("enable_calendar", True)),
            "automations": bool(general.get("enable_automations", True)),
            "apps": bool(general.get("enable_apps", True)),
            "memories": bool(general.get("enable_memories", True)),
            "folders": bool(general.get("enable_folders", True)),
            "message_rating": bool(general.get("enable_message_rating", True)),
            "chat_telemetry": bool(general.get("enable_chat_telemetry", True)),
            "user_webhooks": bool(general.get("enable_user_webhooks", True)),
            "direct_connections": bool(general.get("enable_direct_connections", False)),
            "direct_integrations": bool(
                general.get("enable_direct_integrations", False)
                or integ_cfg.get("enable_direct_integrations", False)
            ),
            "email_notifications": bool(smtp_cfg.get("enabled", False)),
            "email_notify_min_duration": int(smtp_cfg.get("min_duration_seconds", 0) or 0),
            "knowledge": True,
            "web_search": bool(web_cfg.get("enabled", True)),
            "web_search_engines": ["tavily", "searxng"],
            "vector_dbs": ["pgvector", "chroma", "milvus", "qdrant"],
        },
        "ui": {
            "banners": general.get("banners") or [],
            "default_interface_settings": general.get("default_interface_settings") or {},
            "i18n_overrides": general.get("i18n_overrides") or {},
            "response_watermark": general.get("response_watermark") or "",
            "default_prompt_suggestions": iface.get("default_prompt_suggestions") or [],
            "visibility": iface.get("visibility") or {},
            "default_models": models_def.get("default_models") or [],
            "default_pinned_models": models_def.get("default_pinned_models") or [],
        },
        "ai_terms": {
            "enabled": bool(ai_terms.get("enabled", False)),
            "version": str(ai_terms.get("version", "1.0")),
            "title_zh": ai_terms.get("title_zh", DEFAULT_AI_TERMS["title_zh"]),
            "title_en": ai_terms.get("title_en", DEFAULT_AI_TERMS["title_en"]),
            "content_zh": ai_terms.get("content_zh", DEFAULT_AI_TERMS["content_zh"]),
            "content_en": ai_terms.get("content_en", DEFAULT_AI_TERMS["content_en"]),
        },
    }

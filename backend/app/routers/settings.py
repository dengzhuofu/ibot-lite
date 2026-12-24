"""Enterprise system settings management across all Admin Settings sections (P0 + P1)."""

from __future__ import annotations

import asyncio
import time
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_admin_user
from app.models.auth import SystemConfig, User
from app.models.base import epoch_now
from app.models.chat import Chat, ChatMessage
from app.models.knowledge import DocumentChunk
from app.services.mailer import send_email

router = APIRouter()

SectionName = Literal[
    "general_settings",
    "auth_settings",
    "interface_settings",
    "rag_settings",
    "web_search_settings",
    "smtp_settings",
    "subagents_settings",
    "integrations_settings",
    "models_defaults",
    "langfuse_settings",
]


def get_system_settings_defaults() -> dict[str, dict[str, Any]]:
    """Return canonical default values for every system configuration section."""
    s = get_settings()
    return {
        "general_settings": {
            "webui_url": "",
            "response_watermark": "",
            "enable_channels": True,
            "enable_notes": True,
            "enable_calendar": True,
            "enable_automations": True,
            "enable_apps": True,
            "enable_memories": True,
            "enable_memory_system_context": True,
            "enable_folders": True,
            "enable_message_rating": True,
            "enable_chat_telemetry": True,
            "enable_skill_lazy_loading": True,
            "enable_user_webhooks": True,
            "enable_user_status": True,
            "enable_direct_connections": False,
            "enable_direct_integrations": False,
            "banners": [],
            "default_interface_settings": {},
            "i18n_overrides": {},
            "event_webhooks": [],
        },
        "auth_settings": {
            "default_user_role": s.default_user_role,
            "default_group_id": "",
            "enable_login_form": s.enable_login_form,
            "enable_signup": s.enable_signup,
            "enable_api_keys": True,
            "api_key_endpoint_restrictions": False,
            "api_key_allowed_endpoints": "",
            "require_mfa": False,
            "mfa_allow_oauth_bypass": True,
            "mfa_allow_header_bypass": True,
            "pending_user_overlay_title": "",
            "pending_user_overlay_content": "",
            "admin_contact_email": "",
            "oauth_enabled": s.sso_enabled,
            "oauth_signup": True,
            "oauth_merge_accounts_by_email": True,
            "oauth_auto_redirect": False,
            "oauth_role_mapping": False,
            "oauth_group_management": False,
            "oauth_group_creation": False,
            "oauth_update_email": True,
            "oauth_update_name": True,
            "oauth_update_picture": True,
            "ldap_enabled": False,
            "ldap_server_host": "",
            "ldap_server_port": 389,
            "ldap_use_tls": True,
            "ldap_validate_cert": True,
            "ldap_bind_dn": "",
            "ldap_search_base": "",
            "ldap_group_management": False,
            "ldap_group_creation": False,
        },
        "interface_settings": {
            "task_model": "",
            "task_model_external": "",
            "enable_context_compaction": True,
            "compaction_token_threshold": 24000,
            "enable_tool_call_labels": True,
            "enable_tool_permissions": False,
            "enable_tool_permissions_auto": False,
            "enable_tool_search": False,
            "tool_search_threshold": 15,
            "enable_title_generation": True,
            "title_generation_prompt": "",
            "enable_follow_up_generation": True,
            "follow_up_generation_prompt": "",
            "enable_tags_generation": True,
            "tags_generation_prompt": "",
            "enable_retrieval_query_generation": True,
            "enable_search_query_generation": True,
            "query_generation_prompt": "",
            "enable_autocomplete_generation": False,
            "autocomplete_max_length": 100,
            "autocomplete_prompt": "",
            "tools_function_calling_prompt": "",
            "default_prompt_suggestions": [],
            "visibility": {
                "settings.usage": True,
                "settings.detect_artifacts": True,
                "settings.web_search": True,
                "settings.temporary_chat": True,
            },
        },
        "rag_settings": {
            "vector_db": s.vector_db,
            "chroma_persist_dir": "",
            "milvus_uri": "http://127.0.0.1:19530",
            "milvus_token": "",
            "qdrant_url": "http://127.0.0.1:6333",
            "qdrant_api_key": "",
            "content_extraction_engine": "default",
            "tika_server_url": "",
            "docling_server_url": "",
            "external_extractor_url": "",
            "external_extractor_api_key": "",
            "text_splitter": "recursive",
            "markdown_header_splitter": False,
            "chunk_size": 1000,
            "chunk_overlap": 100,
            "embedding_engine": "openai",
            "embedding_api_base": "",
            "embedding_api_key": "",
            "embedding_model": "local-384",
            "embedding_query_prefix": "",
            "embedding_content_prefix": "",
            "embedding_batch_size": 16,
            "async_embedding": True,
            "embedding_concurrent_requests": 4,
            "top_k": 5,
            "hybrid_search": False,
            "reranking_engine": "",
            "reranking_model": "",
            "reranking_api_base": "",
            "reranking_api_key": "",
            "relevance_threshold": 0.0,
            "full_context_mode": False,
            "bypass_embedding": False,
            "rag_template": "",
            "max_file_size_mb": 50,
            "max_file_count": 20,
        },
        "web_search_settings": {
            "enabled": True,
            "require_confirmation": False,
            "engine": s.web_search_engine,
            "tavily_api_key": s.tavily_api_key,
            "searxng_url": s.searxng_url,
            "max_results": 5,
            "concurrent_requests": 5,
            "domain_filter_list": "",
            "bypass_embedding": False,
            "bypass_web_loader": False,
            "web_loader_engine": "default",
            "verify_ssl": True,
            "trust_proxy": False,
        },
        "smtp_settings": {
            "enabled": False,
            "min_duration_seconds": 0,
            "preset": "custom",
            "host": "",
            "port": 587,
            "encryption": "starttls",
            "username": "",
            "password": "",
            "from_email": "",
            "from_name": "iBot",
            "timeout": 20,
            "use_tls": True,
        },
        "subagents_settings": {
            "enabled": True,
            "max_concurrent": 3,
            "enable_background": True,
            "max_background": 2,
            "max_iterations": 10,
            "max_output_chars": 16000,
            "system_prompt": "",
        },
        "integrations_settings": {
            "enable_direct_integrations": False,
            "external_knowledge_sources": [],
        },
        "models_defaults": {
            "default_models": [],
            "default_pinned_models": [],
            "model_order": [],
        },
        "langfuse_settings": {
            "enabled": False,
            "host": "https://cloud.langfuse.com",
            "public_key": "",
            "secret_key": "",
        },
    }


class SmtpTestPayload(BaseModel):
    to_email: str = Field(min_length=3)


class ExternalKnowledgeTestPayload(BaseModel):
    endpoint: str = Field(min_length=8)
    api_key: str = ""
    query: str = "test"
    timeout: int = 10


class VectorTestPayload(BaseModel):
    backend: Literal["pgvector", "chroma", "milvus", "qdrant"]
    chroma_persist_dir: str = ""
    milvus_uri: str = ""
    milvus_token: str = ""
    qdrant_url: str = ""
    qdrant_api_key: str = ""


class ConfigImportPayload(BaseModel):
    config: dict[str, dict[str, Any]] = Field(default_factory=dict)


@router.get("/")
async def get_all_system_settings(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    defaults = get_system_settings_defaults()
    rows = (
        await db.execute(select(SystemConfig).where(SystemConfig.key.in_(list(defaults.keys()))))
    ).scalars().all()
    stored = {r.key: r.value for r in rows if isinstance(r.value, dict)}
    merged = {k: {**defaults[k], **stored.get(k, {})} for k in defaults}
    # Never leak legacy plaintext external_knowledge_sources api_key values
    integ = merged.get("integrations_settings")
    if isinstance(integ, dict) and isinstance(integ.get("external_knowledge_sources"), list):
        sanitized_legacy = []
        for item in integ["external_knowledge_sources"]:
            if isinstance(item, dict):
                clean = {k: v for k, v in item.items() if k != "api_key"}
                clean["has_api_key"] = bool(item.get("api_key"))
                sanitized_legacy.append(clean)
        integ["external_knowledge_sources"] = sanitized_legacy
    return merged


@router.put("/{section}")
async def update_system_setting(
    section: SectionName,
    payload: dict[str, Any],
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    defaults = get_system_settings_defaults()
    merged = {**defaults[section], **payload}
    now = epoch_now()
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == section))
    ).scalar_one_or_none()
    if row is None:
        db.add(SystemConfig(key=section, value=merged, updated_at=now))
    else:
        row.value = merged
        row.updated_at = now

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="settings",
        action="settings.update",
        summary=f"Updated {section}",
        target_type="system_config",
        target_id=section,
    )
    await db.commit()
    return merged


@router.post("/smtp/test")
async def test_smtp_delivery(
    body: SmtpTestPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await send_email(
            db,
            body.to_email.strip(),
            "iBot SMTP Connectivity Test",
            "This test email confirms your iBot SMTP settings are working.",
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"SMTP send failed: {exc}") from exc
    return {"status": "ok", "to": body.to_email.strip()}


@router.post("/external-knowledge/test")
async def test_external_knowledge_source(
    body: ExternalKnowledgeTestPayload,
    _admin: User = Depends(get_admin_user),
):
    """Test connectivity to an external RAG/knowledge retrieval endpoint before saving."""
    endpoint = body.endpoint.strip()
    if not endpoint.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Endpoint must start with http:// or https://")
    headers = {"Content-Type": "application/json"}
    if body.api_key.strip():
        headers["Authorization"] = f"Bearer {body.api_key.strip()}"
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=max(3, min(60, body.timeout))) as client:
            resp = await client.post(endpoint, headers=headers, json={"query": body.query or "test", "k": 3})
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            ok = resp.status_code < 400
            preview = resp.text[:300]
            return {"ok": ok, "status_code": resp.status_code, "elapsed_ms": elapsed_ms, "preview": preview}
    except Exception as exc:
        return {"ok": False, "status_code": 0, "elapsed_ms": 0, "error": str(exc)}


@router.post("/rag/test-vector")
async def test_vector_backend(
    body: VectorTestPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Actively probe connectivity to pgvector, ChromaDB, Milvus, or Qdrant."""
    started = time.perf_counter()
    backend = body.backend

    if backend == "pgvector":
        try:
            ver_row = (
                await db.execute(text("SELECT extversion FROM pg_extension WHERE extname = 'vector'"))
            ).scalar_one_or_none()
            chunk_count = (await db.execute(select(func.count(DocumentChunk.id)))).scalar_one() or 0
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            if not ver_row:
                return {
                    "ok": False,
                    "backend": backend,
                    "elapsed_ms": elapsed_ms,
                    "error": "PostgreSQL connected, but 'vector' (pgvector) extension is not installed.",
                }
            return {
                "ok": True,
                "backend": backend,
                "elapsed_ms": elapsed_ms,
                "detail": f"pgvector v{ver_row} · {chunk_count} chunks",
            }
        except Exception as exc:
            return {"ok": False, "backend": backend, "elapsed_ms": 0, "error": str(exc)}

    if backend == "chroma":
        def _test_chroma() -> str:
            from pathlib import Path
            import chromadb
            from app.core.config import BACKEND_ROOT

            persist_dir = body.chroma_persist_dir.strip() or str(
                (BACKEND_ROOT.parent / "data" / "chroma").resolve()
            )
            Path(persist_dir).mkdir(parents=True, exist_ok=True)
            client = chromadb.PersistentClient(path=persist_dir)
            cols = client.list_collections()
            return f"ChromaDB ({len(cols)} collections)"

        try:
            detail = await asyncio.to_thread(_test_chroma)
            return {
                "ok": True,
                "backend": backend,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
                "detail": detail,
            }
        except Exception as exc:
            return {"ok": False, "backend": backend, "elapsed_ms": 0, "error": str(exc)}

    if backend == "milvus":
        uri = body.milvus_uri.strip()
        if not uri:
            return {"ok": False, "backend": backend, "elapsed_ms": 0, "error": "Milvus URI is required."}

        def _test_milvus() -> str:
            from pymilvus import MilvusClient

            client = MilvusClient(uri=uri, token=body.milvus_token.strip() or None, timeout=5.0)
            try:
                cols = client.list_collections()
                return f"Milvus connected · {len(cols)} collections"
            finally:
                try:
                    client.close()
                except Exception:
                    pass

        try:
            detail = await asyncio.wait_for(asyncio.to_thread(_test_milvus), timeout=8.0)
            return {
                "ok": True,
                "backend": backend,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
                "detail": detail,
            }
        except Exception as exc:
            return {
                "ok": False,
                "backend": backend,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
                "error": str(exc) or "Milvus connection timed out",
            }

    if backend == "qdrant":
        url = body.qdrant_url.strip()
        if not url:
            return {"ok": False, "backend": backend, "elapsed_ms": 0, "error": "Qdrant URL is required."}

        def _test_qdrant() -> str:
            from qdrant_client import QdrantClient

            client = QdrantClient(url=url, api_key=body.qdrant_api_key.strip() or None, timeout=5.0)
            try:
                res = client.get_collections()
                cols = getattr(res, "collections", []) or []
                return f"Qdrant connected · {len(cols)} collections"
            finally:
                try:
                    client.close()
                except Exception:
                    pass

        try:
            detail = await asyncio.wait_for(asyncio.to_thread(_test_qdrant), timeout=8.0)
            return {
                "ok": True,
                "backend": backend,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
                "detail": detail,
            }
        except Exception as exc:
            return {
                "ok": False,
                "backend": backend,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
                "error": str(exc) or "Qdrant connection timed out",
            }

    return {"ok": False, "backend": backend, "elapsed_ms": 0, "error": "Unsupported backend"}


@router.post("/rag/reset-vectors")
async def reset_vector_store(
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Danger zone: delete all indexed document chunks across vector store."""
    res = await db.execute(delete(DocumentChunk))
    deleted = res.rowcount or 0
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="settings",
        action="settings.rag_reset_vectors",
        summary=f"Reset vector chunks ({deleted} deleted)",
    )
    await db.commit()
    return {"status": "ok", "deleted_chunks": deleted}


@router.get("/db/export-config")
async def export_all_config(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Export all persisted system_config entries as JSON."""
    defaults = get_system_settings_defaults()
    rows = (await db.execute(select(SystemConfig))).scalars().all()
    stored = {r.key: r.value for r in rows if isinstance(r.value, dict)}
    merged = {k: {**defaults[k], **stored.get(k, {})} for k in defaults}
    for k, v in stored.items():
        if k not in merged:
            merged[k] = v
    return {"exported_at": epoch_now(), "version": get_settings().app_version, "config": merged}


@router.post("/db/import-config")
async def import_all_config(
    body: ConfigImportPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Import system_config sections from a previously exported JSON payload."""
    defaults = get_system_settings_defaults()
    allowed_keys = set(defaults.keys()) | {"ai_terms"}
    now = epoch_now()
    imported_keys: list[str] = []
    for key, val in body.config.items():
        if key not in allowed_keys or not isinstance(val, dict):
            continue
        merged = {**defaults.get(key, {}), **val}
        row = (await db.execute(select(SystemConfig).where(SystemConfig.key == key))).scalar_one_or_none()
        if row is None:
            db.add(SystemConfig(key=key, value=merged, updated_at=now))
        else:
            row.value = merged
            row.updated_at = now
        imported_keys.append(key)

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="settings",
        action="settings.import_config",
        summary=f"Imported config sections: {', '.join(imported_keys)}",
    )
    await db.commit()
    return {"status": "ok", "imported": imported_keys}


@router.get("/db/export-chats")
async def admin_export_all_chats(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Export all conversations across all users (administrator only)."""
    chats = (await db.execute(select(Chat).order_by(desc(Chat.updated_at)).limit(2000))).scalars().all()
    chat_ids = [c.id for c in chats]
    msgs_by_chat: dict[str, list[dict]] = {}
    if chat_ids:
        msgs = (
            await db.execute(
                select(ChatMessage)
                .where(ChatMessage.chat_id.in_(chat_ids))
                .order_by(ChatMessage.created_at.asc())
            )
        ).scalars().all()
        for m in msgs:
            msgs_by_chat.setdefault(m.chat_id, []).append(
                {
                    "id": m.id,
                    "role": m.role,
                    "content": m.content,
                    "model_id": m.model_id,
                    "created_at": m.created_at,
                }
            )
    return [
        {
            "id": c.id,
            "user_id": c.user_id,
            "title": c.title,
            "model_id": c.model_id,
            "archived": c.archived,
            "created_at": c.created_at,
            "updated_at": c.updated_at,
            "messages": msgs_by_chat.get(c.id, []),
        }
        for c in chats
    ]


@router.get("/db/export-users")
async def admin_export_all_users(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Export user directory summary (without secrets/hashes)."""
    rows = (await db.execute(select(User).order_by(User.created_at.asc()))).scalars().all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "name": u.name,
            "role": u.role,
            "is_active": u.is_active,
            "auth_source": u.auth_source,
            "mfa_enabled": u.mfa_enabled,
            "last_active_at": u.last_active_at,
            "created_at": u.created_at,
        }
        for u in rows
    ]

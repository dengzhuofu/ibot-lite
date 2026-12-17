"""FastAPI application entrypoint for iBot Lite enterprise backend."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.core.access import ensure_schema_upgrades
from app.core.config import get_settings
from app.core.database import engine
from app.routers import (
    analytics,
    apps,
    auth,
    channels,
    chats,
    collaboration,
    config,
    connections,
    extensions,
    files,
    groups,
    health,
    knowledge,
    logs,
    models,
    settings as settings_router,
    sso,
    terms,
    users,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
log = logging.getLogger("ibot_lite")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
    await ensure_schema_upgrades(engine)
    log.info("iBot Lite starting (%s, vector_db=%s)", settings.app_version, settings.vector_db)
    yield
    await engine.dispose()
    log.info("iBot Lite stopped")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.app_name} Enterprise API",
        version=settings.app_version,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Phase 1: Health, Config, Auth, SSO, Users, Groups, Logs, Terms
    app.include_router(health.router, prefix="/api", tags=["health"])
    app.include_router(config.router, prefix="/api", tags=["config"])
    app.include_router(auth.router, prefix="/api/v1/auths", tags=["auth"])
    app.include_router(sso.router, prefix="/api/v1/auths/sso", tags=["sso"])
    app.include_router(users.router, prefix="/api/v1/users", tags=["users"])
    app.include_router(groups.router, prefix="/api/v1/groups", tags=["groups"])
    app.include_router(logs.router, prefix="/api/v1/logs", tags=["logs"])
    app.include_router(terms.router, prefix="/api/v1/terms", tags=["terms"])

    # Phase 2: Model Connections, Models/Groups, Streaming Chats & Folders
    app.include_router(connections.router, prefix="/api/v1/connections", tags=["connections"])
    app.include_router(models.router, prefix="/api/v1/models", tags=["models"])
    app.include_router(chats.router, prefix="/api/v1/chats", tags=["chats"])

    # Phase 3: Files, Knowledge Base RAG (4 vector backends) & Web Search (Tavily/SearXNG)
    app.include_router(files.router, prefix="/api/v1/files", tags=["files"])
    app.include_router(knowledge.router, prefix="/api/v1/knowledge", tags=["knowledge"])

    # Phase 4: MCP Servers, Python Tools/Functions, Skills, Prompts, Memories, Web Apps & Groups
    app.include_router(extensions.router, prefix="/api/v1/extensions", tags=["extensions"])
    app.include_router(apps.router, prefix="/api/v1/apps", tags=["apps"])

    # Phase 5: Channels, Notes, Calendar, Automations & Notifications
    app.include_router(channels.router, prefix="/api/v1/channels", tags=["channels"])
    app.include_router(collaboration.notes_router, prefix="/api/v1/notes", tags=["notes"])
    app.include_router(collaboration.calendar_router, prefix="/api/v1/calendars", tags=["calendars"])
    app.include_router(
        collaboration.automations_router, prefix="/api/v1/automations", tags=["automations"]
    )
    app.include_router(
        collaboration.notifications_router,
        prefix="/api/v1/notifications",
        tags=["notifications"],
    )

    # Phase 6: Analytics & Admin System Settings
    app.include_router(analytics.router, prefix="/api/v1/analytics", tags=["analytics"])
    app.include_router(settings_router.router, prefix="/api/v1/settings", tags=["settings"])

    # Serve built React SPA when present (production single-port mode)
    frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if frontend_dist.is_dir():
        assets_dir = frontend_dist / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(full_path: str):
            if full_path.startswith("api/"):
                return JSONResponse(status_code=404, content={"detail": "Not found"})
            candidate = frontend_dist / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(
                str(frontend_dist / "index.html"),
                headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
            )

    return app


app = create_app()

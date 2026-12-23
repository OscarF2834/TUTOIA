"""Fábrica de registro de los Módulos 1, 2, 3 y V2 en la aplicación FastAPI."""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.core.container import Container
from app.core.settings import get_settings
from app.presentation.api.v1.routers.defense_router import router as defense_router
from app.presentation.api.v1.routers.fdc_router import router as fdc_router
from app.presentation.api.v1.routers.validation_router import router as validation_router
from app.presentation.api.v2.routers.aura_v2_fdc_router import (
    router as aura_v2_fdc_router,
)
from app.presentation.api.v2.routers.aura_v2_live_router import (
    router as aura_v2_live_router,
)
from app.presentation.api.v2.routers.aura_v2_router import router as aura_v2_router
from app.presentation.api.v2.routers.aura_v2_session_router import (
    router as aura_v2_session_router,
)
from app.presentation.error_handlers import register_exception_handlers


def register_fdc_module(app: FastAPI, container: Container | None = None) -> None:
    """Inicializa contenedor, esquema DB opcional, ciclo lifespan, rutas v1/v2 y error handlers."""
    resolved = container or Container(get_settings())
    if resolved.settings.DB_AUTO_CREATE:
        resolved.init_db()
    app.state.container = resolved

    previous_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def _managed_lifespan(target_app: FastAPI):
        async with previous_lifespan(target_app) as state:
            try:
                yield state
            finally:
                resolved.close()

    app.router.lifespan_context = _managed_lifespan
    app.include_router(fdc_router, prefix="/api/v1")
    app.include_router(defense_router, prefix="/api/v1")
    app.include_router(validation_router, prefix="/api/v1")
    app.include_router(aura_v2_router, prefix="/api/v2")
    app.include_router(aura_v2_fdc_router, prefix="/api/v2")
    app.include_router(aura_v2_session_router, prefix="/api/v2")
    app.include_router(aura_v2_live_router, prefix="/api/v2")
    register_exception_handlers(app)

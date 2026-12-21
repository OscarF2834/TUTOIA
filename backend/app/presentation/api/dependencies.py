"""Dependencias FastAPI para sesiones DB y fachadas."""
from collections.abc import Generator

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.application.facades.aura_v2_facade import AuraV2Facade
from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.application.facades.fdc_ingestion_facade import FdcIngestionFacade
from app.application.facades.sustentacion_facade import SustentacionFacade
from app.application.facades.validation_history_facade import ValidationHistoryFacade
from app.core.container import Container


def get_container(request: Request) -> Container:
    """Obtiene el contenedor desde app.state."""
    return request.app.state.container


def get_db_session(
    container: Container = Depends(get_container),
) -> Generator[Session, None, None]:
    """Abre y cierra una sesión SQLAlchemy por petición HTTP."""
    session = container.session_factory()
    try:
        yield session
    finally:
        session.close()


def get_fdc_facade(
    container: Container = Depends(get_container),
    session: Session = Depends(get_db_session),
) -> FdcIngestionFacade:
    """Provee FdcIngestionFacade acoplada a la sesión de la petición."""
    return container.fdc_facade(session)


def get_defense_facade(
    container: Container = Depends(get_container),
    session: Session = Depends(get_db_session),
) -> SustentacionFacade:
    """Provee SustentacionFacade acoplada a la sesión de la petición."""
    return container.defense_facade(session)


def get_validation_facade(
    container: Container = Depends(get_container),
    session: Session = Depends(get_db_session),
) -> ValidationHistoryFacade:
    """Provee ValidationHistoryFacade acoplada a la sesión de la petición."""
    return container.validation_facade(session)


def get_aura_v2_facade(
    container: Container = Depends(get_container),
) -> AuraV2Facade:
    """Provee AuraV2Facade aislada para endpoints conversacionales de V2."""
    return container.aura_v2_facade()


def get_aura_v2_session_facade(
    container: Container = Depends(get_container),
    session: Session = Depends(get_db_session),
) -> AuraV2SessionFacade:
    """Provee AuraV2SessionFacade acoplada a la sesión de la petición."""
    return container.aura_v2_session_facade(session)

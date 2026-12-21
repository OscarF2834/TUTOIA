"""Caso de uso: consultar una sesión de sustentación exclusiva de TutoIA V2."""
from uuid import UUID

from app.application.dto.aura_v2_session_dtos import (
    V2DefenseSessionView,
    build_v2_session_view,
)
from app.domain.exceptions.defense_exceptions import DefenseSessionNotFoundError
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.rubric_provider_port import RubricProviderPort

V2_EXPERIENCE_VERSION = "v2"


class GetV2DefenseSessionUseCase:
    """Recupera una sesión V2 garantizando aislamiento estricto frente a sesiones V1."""

    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        rubric_provider: RubricProviderPort,
    ) -> None:
        self._defense_repo = defense_repo
        self._rubric_provider = rubric_provider

    def execute(self, session_id: UUID) -> V2DefenseSessionView:
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación V2 '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        turns = self._defense_repo.list_turns(session_id)
        rubric = self._rubric_provider.get_rubric()
        return build_v2_session_view(session, turns, rubric, idempotent_reused=False)

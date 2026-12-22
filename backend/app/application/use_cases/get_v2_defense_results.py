"""Caso de uso: consultar resultados finales consolidados de una sesión V2 completada."""
from uuid import UUID

from app.application.dto.aura_v2_results_dtos import (
    V2DefenseResultsView,
    build_v2_defense_results_view,
)
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotCompletedError,
    DefenseSessionNotFoundError,
)
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.rubric_provider_port import RubricProviderPort

V2_EXPERIENCE_VERSION = "v2"


class GetV2DefenseResultsUseCase:
    """Recupera en modo solo lectura los resultados persistidos de una sesión V2 finalizada."""

    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        rubric_provider: RubricProviderPort,
    ) -> None:
        self._defense_repo = defense_repo
        self._rubric_provider = rubric_provider

    def execute(self, session_id: UUID) -> V2DefenseResultsView:
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación V2 '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        if (
            session.state != DefenseStateStatus.COMPLETED
            or session.final_summary is None
            or session.overall_score is None
        ):
            raise DefenseSessionNotCompletedError(
                message="La sesión de sustentación V2 aún no ha finalizado; no hay resultados finales disponibles.",
                context={"session_id": str(session_id), "state": session.state.value},
            )
        turns = self._defense_repo.list_turns(session_id)
        rubric = self._rubric_provider.get_rubric()
        return build_v2_defense_results_view(session, turns, rubric)

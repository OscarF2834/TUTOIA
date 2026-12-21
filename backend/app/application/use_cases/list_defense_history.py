"""Caso de uso: consultar historial de sustentaciones y evaluaciones humanas por sesión."""
from uuid import UUID

from app.application.dto.validation_dtos import DefenseHistoryPage, ListDefenseHistoryQuery
from app.domain.entities.human_evaluation import HumanJuryEvaluation
from app.domain.exceptions.defense_exceptions import DefenseSessionNotFoundError
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.validation_repository_port import HumanEvaluationRepositoryPort


class ListDefenseHistoryUseCase:
    """Orquesta consulta paginada de historial y evaluaciones docentes de una sesión."""

    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        validation_repo: HumanEvaluationRepositoryPort,
    ) -> None:
        self._defense_repo = defense_repo
        self._validation_repo = validation_repo

    def execute(self, query: ListDefenseHistoryQuery) -> DefenseHistoryPage:
        safe_limit = max(1, min(200, query.limit))
        safe_offset = max(0, query.offset)
        items, total = self._validation_repo.list_defense_history(
            fdc_type=query.fdc_type,
            state=query.state,
            q=query.q,
            limit=safe_limit,
            offset=safe_offset,
        )
        return DefenseHistoryPage(
            items=items,
            total=total,
            limit=safe_limit,
            offset=safe_offset,
        )

    def list_session_evaluations(self, session_id: UUID) -> list[HumanJuryEvaluation]:
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != "v1":
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        return self._validation_repo.list_evaluations_by_session(session_id)

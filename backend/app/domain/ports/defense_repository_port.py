"""Puerto de persistencia para sesiones y turnos de sustentación."""
from datetime import datetime
from typing import Protocol
from uuid import UUID

from app.domain.entities.defense_session import DefenseSession, DefenseTurn


class DefenseSessionRepositoryPort(Protocol):
    """Contrato de persistencia para DefenseSession y DefenseTurn."""

    def add_session(self, session: DefenseSession) -> None:
        """Inserta una nueva sesión de sustentación."""

    def update_session(self, session: DefenseSession) -> None:
        """Actualiza el estado y avance de una sesión existente."""

    def delete_session(self, session_id: UUID) -> None:
        """Elimina una sesión (usado para liberar reservas fallidas en PREPARING)."""

    def delete_stale_preparing_session(self, session_id: UUID, stale_before: datetime) -> bool:
        """Elimina atómicamente una reserva V2 en PREPARING solo si expiró antes de stale_before."""

    def touch_preparing_reservation(self, session_id: UUID, refreshed_at: datetime) -> bool:
        """Renueva el timestamp de una reserva V2 activa en PREPARING (heartbeat)."""

    def finalize_preparing_session(self, session: DefenseSession) -> bool:
        """Transiciona atómicamente una reserva PREPARING propia a AURA_SPEAKING."""

    def get_session(self, session_id: UUID) -> DefenseSession | None:
        """Recupera una sesión por su identificador."""

    def get_session_by_idempotency_key(self, idempotency_key: str) -> DefenseSession | None:
        """Recupera una sesión previamente registrada con la misma clave de idempotencia."""

    def get_active_session_for_document(
        self,
        fdc_document_id: UUID,
        experience_version: str,
    ) -> DefenseSession | None:
        """Recupera la sesión activa más reciente de una versión para un documento FDC."""

    def add_turn(self, turn: DefenseTurn) -> None:
        """Agrega un turno evaluado a la sesión."""

    def list_turns(self, session_id: UUID) -> list[DefenseTurn]:
        """Lista todos los turnos de una sesión ordenados por turn_number."""

    def get_turn_by_idempotency_key(
        self,
        session_id: UUID,
        idempotency_key: str,
    ) -> DefenseTurn | None:
        """Recupera un turno previamente persistido con la misma clave en la sesión."""

    def claim_session_for_turn_evaluation(
        self,
        session_id: UUID,
        expected_question_index: int,
        expected_is_follow_up: bool,
        lock_token: str,
        locked_at: datetime,
    ) -> str | None:
        """Valida identidad exacta y reclama EVALUATING_TURN con token de propiedad."""

    def release_stale_turn_evaluation_claim(
        self,
        session_id: UUID,
        stale_before: datetime,
    ) -> bool:
        """Libera atómicamente una reserva EVALUATING_TURN cuyo heartbeat expiró."""

    def touch_turn_evaluation_reservation(
        self,
        session_id: UUID,
        lock_token: str,
        refreshed_at: datetime,
    ) -> bool:
        """Renueva el heartbeat de la reserva solo si el token sigue siendo propietario."""

    def finalize_turn_evaluation(
        self,
        session: DefenseSession,
        turn: DefenseTurn,
        lock_token: str,
    ) -> bool:
        """Actualiza la sesión verificando token antes de insertar el turno evaluado."""

    def release_turn_evaluation_claim(
        self,
        session_id: UUID,
        lock_token: str,
        restore_state: str,
    ) -> bool:
        """Libera la reserva EVALUATING_TURN únicamente si el token coincide."""

"""Decorador de resiliencia para el diálogo de sustentación (RNF-04)."""
from collections.abc import Callable
import logging

from app.domain.ports.defense_ai_ports import (
    DefenseAiDialogPort,
    DefensePreparationInput,
    DefensePreparationResult,
    TurnEvaluationInput,
    TurnEvaluationResult,
)

logger = logging.getLogger("tutoia.ai.resilience")


class FallbackDefenseDialogAdapter:
    """Intenta el proveedor primario (Gemini) y cae al secundario local si falla."""

    def __init__(
        self,
        primary: DefenseAiDialogPort,
        secondary: DefenseAiDialogPort,
        primary_name: str = "gemini",
        secondary_name: str = "heuristic",
        on_fallback: Callable[[str, str, str], None] | None = None,
    ) -> None:
        self._primary = primary
        self._secondary = secondary
        self._primary_name = primary_name
        self._secondary_name = secondary_name
        self._on_fallback = on_fallback

    def generate_session_plan(self, payload: DefensePreparationInput) -> DefensePreparationResult:
        """Genera plan con Gemini y activa contingencia local si falla la nube."""
        try:
            return self._primary.generate_session_plan(payload)
        except Exception as exc:
            logger.warning(
                "Diálogo IA primario (%s) falló en generate_session_plan | detail=%s | usando=%s",
                self._primary_name,
                exc,
                self._secondary_name,
            )
            result = self._secondary.generate_session_plan(payload)
            if self._on_fallback is not None:
                self._on_fallback("generate_session_plan", str(exc), result.model_used)
            return result

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        """Evalúa turno con Gemini y activa contingencia local si falla la nube."""
        try:
            return self._primary.evaluate_turn(payload)
        except Exception as exc:
            logger.warning(
                "Diálogo IA primario (%s) falló en evaluate_turn | detail=%s | usando=%s",
                self._primary_name,
                exc,
                self._secondary_name,
            )
            result = self._secondary.evaluate_turn(payload)
            if self._on_fallback is not None:
                self._on_fallback("evaluate_turn", str(exc), result.model_used)
            return result

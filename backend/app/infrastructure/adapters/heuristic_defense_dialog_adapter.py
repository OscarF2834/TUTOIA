"""Adaptador heurístico local de contingencia para diálogo y evaluación oral (RNF-04)."""
import re
import time
import unicodedata

from app.domain.entities.defense_session import PlannedQuestion
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.rubric import compute_weighted_score
from app.domain.ports.defense_ai_ports import (
    DefensePreparationInput,
    DefensePreparationResult,
    TurnEvaluationInput,
    TurnEvaluationResult,
)
from app.domain.strategies.defense_stage_policy import resolve_defense_stage_policy

HEURISTIC_DIALOG_MODEL = "heuristic-local"

_TOKEN_RE = re.compile(r"[a-z0-9]{4,}")
_CONNECTORS = (
    "porque", "debido", "mediante", "permite", "objetivo", "ademas", "primero",
    "luego", "finalmente", "embargo", "lograr", "atraves", "ejemplo", "evidencia",
)
_THEORY_MARKERS = (
    "modelo", "arquitectura", "sistema", "enfoque", "referente", "marco", "criterio",
    "norma", "teoria", "algoritmo", "estrategia", "patron", "protocolo", "analisis",
)
_METHOD_MARKERS = (
    "fase", "etapa", "prueba", "validacion", "instrumento", "muestra", "metrica",
    "prototipo", "implementacion", "diseno", "cronograma", "indicador", "resultado",
)
_PROSPECTIVE_MARKERS = ("vamos", "planeamos", "esperamos", "proponemos", "buscamos", "sera")


def _norm(text: str) -> str:
    stripped = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in stripped if not unicodedata.combining(ch))


def _tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(_norm(text)))


def _clamp(value: float, low: float = 1.5, high: float = 4.7) -> float:
    return round(max(low, min(high, value)), 2)


def _short_snippet(text: str, limit: int = 85) -> str:
    clean = " ".join(text.split()).strip(" .")
    if len(clean) <= limit:
        return clean
    cut = clean[:limit].rsplit(" ", 1)[0].strip(" ,;:")
    return f"{cut}..." if cut else clean[:limit]


class HeuristicDefenseDialogAdapter:
    """Implementa DefenseAiDialogPort localmente sin red cuando Gemini no está disponible."""

    def generate_session_plan(self, payload: DefensePreparationInput) -> DefensePreparationResult:
        started = time.perf_counter()
        policy = resolve_defense_stage_policy(payload.fdc_type)
        student = payload.project.formatted_authors_greeting()
        is_team = payload.project.is_team()
        syn = payload.analysis.academic_synthesis
        greet = "bienvenidos" if is_team else "bienvenido"
        is_124 = payload.fdc_type == FdcType.FDC_124

        q0 = (
            f"Hola {student}, {greet} a su sustentación sobre { _short_snippet(payload.project.title, 70) }. "
            "Cuéntame, ¿qué problemática central identificaron en el documento y por qué es relevante para las UTS?"
            if is_team
            else f"Hola {student}, {greet} a tu sustentación sobre { _short_snippet(payload.project.title, 70) }. "
            "Cuéntame, ¿qué problemática central identificaste y por qué es relevante para las UTS?"
        )
        q1 = (
            "¿Por qué eligieron esta propuesta y cuál es su aporte principal frente a la necesidad planteada?"
            if is_124
            else "¿Qué referentes teóricos o tecnológicos fundamentaron la solución que desarrollaron?"
        )
        q2 = (
            "¿Cómo planean articular los objetivos específicos con las fases y el enfoque metodológico propuesto?"
            if is_124
            else "¿Cómo aplicaron la metodología y la arquitectura del proyecto para cumplir sus objetivos?"
        )
        q3 = (
            "¿Qué entregables concretos esperan obtener al finalizar y cómo planean validarlos?"
            if is_124
            else "¿Qué resultados concretos arrojaron las pruebas o validación y qué conclusiones destacan?"
        )

        questions = [
            PlannedQuestion(0, "PROBLEMA", q0, f"Claridad del problema ({_short_snippet(syn.central_problem, 60)}).", source_section=policy.default_source_section(0)),
            PlannedQuestion(1, "FUNDAMENTACION", q1, "Justificación y sustento conceptual o técnico.", source_section=policy.default_source_section(1)),
            PlannedQuestion(2, "METODOLOGIA_O_PLAN", q2, f"Coherencia metodológica ({_short_snippet(syn.research_type_and_approach, 55)}).", source_section=policy.default_source_section(2)),
            PlannedQuestion(3, "RESULTADOS_O_VALIDACION", q3, f"Alcance y validación ({_short_snippet(syn.validation_scope, 55)}).", source_section=policy.default_source_section(3)),
        ]
        vocab = self._build_vocabulary(payload)
        return DefensePreparationResult(
            questions=questions,
            custom_vocabulary=vocab,
            model_used=HEURISTIC_DIALOG_MODEL,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        started = time.perf_counter()
        norm_ans = _norm(payload.student_transcript)
        ans_words = norm_ans.split()
        ans_tokens = _tokens(payload.student_transcript)
        syn = payload.analysis.academic_synthesis
        ref_text = " ".join([
            payload.asked_text,
            payload.question.evaluation_focus,
            syn.central_problem,
            syn.general_objective,
            " ".join(syn.specific_objectives),
            syn.research_type_and_approach,
            " ".join(syn.technologies_and_instruments),
            syn.validation_scope,
            syn.results_and_conclusions_summary,
        ])
        ref_tokens = _tokens(ref_text)

        overlap = len(ans_tokens & ref_tokens)
        len_bonus = min(1.3, len(ans_words) / 28.0)
        conn_hits = sum(1 for c in _CONNECTORS if c in norm_ans)
        theory_hits = sum(1 for t in _THEORY_MARKERS if t in norm_ans)
        method_hits = sum(1 for m in _METHOD_MARKERS if m in norm_ans)
        stage_bonus = 0.25 if (payload.fdc_type == FdcType.FDC_124 and any(p in norm_ans for p in _PROSPECTIVE_MARKERS)) else 0.0

        raw_scores = {
            "pertinencia": _clamp(2.4 + min(1.2, overlap * 0.22) + len_bonus * 0.7 + stage_bonus),
            "coherencia": _clamp(2.5 + min(1.0, conn_hits * 0.35) + len_bonus * 0.8),
            "fundamentacion": _clamp(2.3 + min(1.1, theory_hits * 0.32) + min(0.9, overlap * 0.16) + stage_bonus),
            "metodologia": _clamp(2.3 + min(1.1, method_hits * 0.32) + len_bonus * 0.7 + stage_bonus),
        }
        criterion_scores = {
            c.code: (raw_scores.get(c.code, 3.0), self._criterion_rationale(c.code, raw_scores.get(c.code, 3.0), overlap))
            for c in payload.rubric.criteria
        }
        weighted = compute_weighted_score({k: v[0] for k, v in criterion_scores.items()}, payload.rubric)

        needs_follow_up = (
            not payload.is_follow_up_turn
            and weighted < payload.jury_strategy.follow_up_score_threshold
        )
        follow_up = self._build_follow_up(payload) if needs_follow_up else None
        student = payload.project.formatted_authors_greeting()
        transition = (
            f"Muy bien, {student}, tomo nota de tu explicación sobre este punto. "
            "Pasemos ahora al siguiente aspecto de tu trabajo."
        )
        strengths = ["Mantiene relación directa con el eje evaluado del proyecto."] if overlap >= 2 else ["Presenta una idea inicial comprensible del trabajo."]
        improvements = (
            ["Profundizar con mayor precisión técnica, métricas o referentes del documento FDC."]
            if weighted < 4.0
            else ["Sostener el nivel de detalle técnico durante el resto de la sustentación."]
        )
        return TurnEvaluationResult(
            criterion_scores=criterion_scores,
            turn_feedback="Evaluación generada en modo de contingencia local trazable según la rúbrica UTS.",
            strengths=strengths,
            improvements=improvements,
            ai_recommends_follow_up=needs_follow_up,
            follow_up_question=follow_up,
            transition_message=transition,
            model_used=HEURISTIC_DIALOG_MODEL,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    @staticmethod
    def _criterion_rationale(code: str, score: float, overlap: int) -> str:
        return f"Criterio {code} valorado en {score:.2f} (contingencia local, {overlap} coincidencias léxicas con el FDC)."

    @staticmethod
    def _build_follow_up(payload: TurnEvaluationInput) -> str:
        if payload.fdc_type == FdcType.FDC_124:
            return "¿Podrías precisar con un ejemplo concreto cómo planean abordar este punto en su propuesta?"
        return "¿Podrías precisar qué evidencia o resultado concreto del proyecto respalda lo que acabas de explicar?"

    @staticmethod
    def _build_vocabulary(payload: DefensePreparationInput) -> list[str]:
        raw = ["TutoIA", "AURA", "UTS", "GRIIS", *payload.analysis.academic_synthesis.technologies_and_instruments]
        raw.extend(w for w in payload.project.title.split() if len(w) >= 4)
        seen: set[str] = set()
        vocab: list[str] = []
        for item in raw:
            clean = item.strip(" .,;:")
            if clean and clean.lower() not in seen:
                seen.add(clean.lower())
                vocab.append(clean)
        return vocab[:50]

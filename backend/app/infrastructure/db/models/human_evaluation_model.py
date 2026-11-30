"""Modelo ORM para la tabla human_jury_evaluations."""
from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, Float, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.db.base import Base, JsonVariant


class HumanEvaluationModel(Base):
    """Representación relacional de una evaluación paralela de jurado humano."""

    __tablename__ = "human_jury_evaluations"

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    session_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("defense_sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    evaluator_name: Mapped[str] = mapped_column(String(150), nullable=False)
    evaluator_role: Mapped[str] = mapped_column(String(40), nullable=False)
    criteria_scores: Mapped[dict[str, float]] = mapped_column(JsonVariant, nullable=False)
    weighted_score: Mapped[float] = mapped_column(Float, nullable=False)
    human_verdict: Mapped[str] = mapped_column(String(40), nullable=False)
    observations: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

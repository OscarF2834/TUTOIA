"""Modelo ORM para la tabla defense_sessions."""
from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.db.base import Base, JsonVariant


class DefenseSessionModel(Base):
    """Representación relacional de una sesión de sustentación oral."""

    __tablename__ = "defense_sessions"
    __table_args__ = (
        Index(
            "uq_defense_sessions_active_v2_doc",
            "fdc_document_id",
            unique=True,
            sqlite_where=text("experience_version = 'v2' AND state != 'COMPLETED'"),
            postgresql_where=text("experience_version = 'v2' AND state != 'COMPLETED'"),
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    fdc_document_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("fdc_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    jury_profile: Mapped[str] = mapped_column(String(40), nullable=False)
    state: Mapped[str] = mapped_column(String(30), nullable=False)
    current_question_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    planned_questions: Mapped[list[dict]] = mapped_column(JsonVariant, nullable=False)
    custom_vocabulary: Mapped[list[str]] = mapped_column(JsonVariant, nullable=False)
    overall_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    final_summary: Mapped[dict | None] = mapped_column(JsonVariant, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    experience_version: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default="v1",
        server_default="v1",
        index=True,
    )
    max_follow_ups_per_question: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    idempotency_key: Mapped[str | None] = mapped_column(
        String(120),
        nullable=True,
        unique=True,
        index=True,
    )
    ai_fallback_used: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default="0",
    )
    planning_model_used: Mapped[str] = mapped_column(
        String(80),
        nullable=False,
        default="",
        server_default="",
    )
    evaluating_lock_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    evaluating_lock_heartbeat_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    evaluating_previous_state: Mapped[str | None] = mapped_column(String(30), nullable=True)

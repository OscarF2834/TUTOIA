"""Configuración tipada de los Módulos 1 y 2 con pydantic-settings."""
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

APP_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = APP_DIR.parent


def _parse_model_csv(csv_value: str, primary: str) -> list[str]:
    """Convierte lista separada por comas en lista deduplicada sin el principal."""
    clean_primary = primary.strip()
    seen: set[str] = {clean_primary} if clean_primary else set()
    models: list[str] = []
    for raw in csv_value.split(","):
        candidate = raw.strip()
        if candidate and candidate not in seen:
            seen.add(candidate)
            models.append(candidate)
    return models


class Settings(BaseSettings):
    """Parámetros tipados para persistencia, FDC, sustentación y Google Gemini."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "TutoIA"
    VERSION: str = "1.0.0"

    DATABASE_URL: str = "sqlite:///./tutoia_dev.db"
    DB_AUTO_CREATE: bool = True

    GEMINI_API_KEY: str = ""
    GEMINI_ANALYSIS_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_DIALOG_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_FALLBACK_MODELS: str = "gemini-3.8-flash"
    GEMINI_DIALOG_FALLBACK_MODELS: str = "gemini-3.8-flash,gemini-2.5-flash"
    GEMINI_TRANSCRIBE_FALLBACK_MODELS: str = "gemini-3.8-flash,gemini-2.5-flash"
    GEMINI_TTS_MODEL: str = "gemini-3.8-flash-lite-tts"
    GEMINI_TTS_FALLBACK_MODELS: str = "gemini-2.5-flash-preview-tts"
    GEMINI_TTS_VOICE: str = "Aoede"
    GEMINI_TTS_TIMEOUT_SECONDS: int = Field(default=15, ge=5, le=30)
    GEMINI_TTS_MAX_RETRIES: int = Field(default=0, ge=0, le=2)
    TTS_PROVIDER: str = "gemini"
    EDGE_TTS_VOICE: str = "es-CO-SalomeNeural"
    EDGE_TTS_RATE: str = "-6%"
    EDGE_TTS_PITCH: str = "-3Hz"
    GEMINI_TRANSCRIBE_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_MAX_RETRIES: int = Field(default=1, ge=0)
    GEMINI_RETRY_BASE_DELAY_SECONDS: float = Field(default=1.5, ge=0.0)
    GEMINI_TIMEOUT_SECONDS: int = Field(default=45, ge=5)

    FDC_MAX_UPLOAD_MB: int = 20
    FDC_MIN_TEXT_CHARS: int = 500
    FDC_STORAGE_DIR: Path = BACKEND_DIR / "storage"
    RUBRICS_DIR: Path = APP_DIR / "data"

    DEFENSE_MAX_AUDIO_MB: int = 20
    DEFENSE_MIN_WORDS: int = 4

    V2_TTS_TIMEOUT_SECONDS: float = Field(default=10.0, ge=0.1, le=30.0)
    V2_EDGE_CONNECT_TIMEOUT_SECONDS: int = Field(default=5, ge=1, le=15)
    V2_TTS_MAX_CONCURRENCY: int = Field(default=4, ge=1, le=16)
    V2_SPEECH_RATE_LIMIT_REQUESTS: int = Field(default=20, ge=1, le=200)
    V2_SPEECH_RATE_LIMIT_WINDOW_SECONDS: int = Field(default=60, ge=1, le=600)
    V2_SPEECH_MAX_TRACKED_CLIENTS: int = Field(default=256, ge=1, le=2048)
    V2_ENABLE_GEMINI_TTS_FALLBACK: bool = False
    V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW: int = Field(default=5, ge=1, le=60)
    V2_ANALYSIS_STREAM_TIMEOUT_SECONDS: float = Field(default=90.0, ge=0.2, le=300.0)
    V2_MAX_FOLLOW_UPS_PER_QUESTION: int = Field(default=1, ge=0, le=3)
    V2_SESSION_PREPARING_TTL_SECONDS: float = Field(default=60.0, ge=0.05, le=600.0)
    V2_TURN_EVALUATION_TTL_SECONDS: float = Field(default=45.0, ge=0.05, le=600.0)

    # AURA Live Experimental (Fase 5.5C / 5.5D.2A) — aislado y deshabilitado por defecto
    V2_LIVE_ENABLED: bool = False
    V2_LIVE_NATIVE_ENABLED: bool = False
    V2_LIVE_USE_MOCK: bool = False
    V2_LIVE_MODEL: str = "gemini-live-1"
    V2_LIVE_FALLBACK_MODELS: str = "gemini-4-live"
    V2_LIVE_VOICE: str = "Fola"
    V2_LIVE_LANGUAGE: str = "es-CO"
    V2_LIVE_THINKING_LEVEL: str = "MINIMAL"
    V2_LIVE_MAX_DURATION_SECONDS: int = Field(default=300, ge=30, le=1800)
    V2_LIVE_SILENCE_DURATION_MS: int = Field(default=1800, ge=500, le=5000)

    @field_validator("DATABASE_URL")
    @classmethod
    def _resolve_relative_sqlite_url(cls, value: str) -> str:
        prefix = "sqlite:///./"
        if value.startswith(prefix):
            rel_path = value[len(prefix):]
            abs_path = (BACKEND_DIR / rel_path).resolve()
            return f"sqlite:///{abs_path.as_posix()}"
        return value

    @property
    def gemini_fallback_models(self) -> list[str]:
        """Modelos de respaldo para análisis FDC."""
        return _parse_model_csv(self.GEMINI_FALLBACK_MODELS, self.GEMINI_ANALYSIS_MODEL)

    @property
    def gemini_dialog_fallback_models(self) -> list[str]:
        """Modelos de respaldo para generación de preguntas y evaluación oral."""
        return _parse_model_csv(self.GEMINI_DIALOG_FALLBACK_MODELS, self.GEMINI_DIALOG_MODEL)

    @property
    def gemini_tts_fallback_models(self) -> list[str]:
        """Modelos de respaldo para síntesis de voz neuronal (TTS)."""
        return _parse_model_csv(self.GEMINI_TTS_FALLBACK_MODELS, self.GEMINI_TTS_MODEL)

    @property
    def gemini_transcribe_fallback_models(self) -> list[str]:
        """Modelos de respaldo para transcripción multimodal de audio (STT)."""
        return _parse_model_csv(self.GEMINI_TRANSCRIBE_FALLBACK_MODELS, self.GEMINI_TRANSCRIBE_MODEL)

    @property
    def v2_live_fallback_models(self) -> list[str]:
        """Modelos de respaldo para AURA Live experimental."""
        return _parse_model_csv(self.V2_LIVE_FALLBACK_MODELS, self.V2_LIVE_MODEL)

    @property
    def fdc_max_upload_bytes(self) -> int:
        """Límite máximo de carga FDC en bytes."""
        return self.FDC_MAX_UPLOAD_MB * 1024 * 1024

    @property
    def defense_max_audio_bytes(self) -> int:
        """Límite máximo de carga de audio en bytes."""
        return self.DEFENSE_MAX_AUDIO_MB * 1024 * 1024


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Retorna instancia cacheada de configuración."""
    return Settings()

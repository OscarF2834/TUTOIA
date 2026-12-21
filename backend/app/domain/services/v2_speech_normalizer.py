"""Normalizador fonético exclusivo de TutoIA V2 (no modifica V0 ni V1)."""
import re

from app.domain.services.speech_normalizer import normalize_speech_text

_V2_PHONETIC_OVERRIDES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?i)\bTuto\s*IA\b"), "Tutoía"),
    (re.compile(r"\bAURA\b"), "Aura"),
    (re.compile(r"(?i)\bF-?DC[\s_-]?125\b"), "efe de ce, ciento veinticinco"),
)


def normalize_v2_speech_text(text: str) -> str:
    """Aplica pronunciación natural aprobada para V2 y delega el resto al normalizador base."""
    if not text or not text.strip():
        return ""
    prepared = text
    for pattern, replacement in _V2_PHONETIC_OVERRIDES:
        prepared = pattern.sub(replacement, prepared)
    return normalize_speech_text(prepared)

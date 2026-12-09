"""Servicio puro de dominio para normalización fonética de textos de AURA."""
import re

_UNITS_0_TO_29: tuple[str, ...] = (
    "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
    "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete",
    "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés",
    "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
)

_TENS: tuple[str, ...] = (
    "", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa",
)

_GRADE_RATIO_RE = re.compile(
    r"(?<!\d)(?<!\d\.)([0-5])(?:[.,](\d{1,2}))?\s*(?:/|sobre)\s*([1-5])(?:[.,](\d{1,2}))?(?!\d)(?!\.\d)"
)
_DECIMAL_RE = re.compile(r"(?<!\d)(?<!\d\.)(\d{1,2})[.,](\d{1,2})(?!\d)(?!\.\d)")

_ABBREVIATIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?i)\bp\.\s*ej\.(?!\w)"), "por ejemplo"),
    (re.compile(r"(?i)\bej\.(?!\w)"), "por ejemplo"),
    (re.compile(r"(?i)\bvs\.?(?!\w)"), "versus"),
    (re.compile(r"(?i)\betc\.(?!\w)"), "etcétera"),
    (re.compile(r"(?i)\baprox\.(?!\w)"), "aproximadamente"),
    (re.compile(r"(?i)\bm[aá]x\.(?!\w)"), "máximo"),
    (re.compile(r"(?i)\bm[ií]n\.(?!\w)"), "mínimo"),
    (re.compile(r"(?i)\bp[aá]gs\.(?!\w)"), "páginas"),
    (re.compile(r"(?i)\bp[aá]g\.(?!\w)"), "página"),
    (re.compile(r"(?i)\bcap\.(?!\w)"), "capítulo"),
    (re.compile(r"(?i)\bart\.(?!\w)"), "artículo"),
    (re.compile(r"(?i)\bn[uú]m\.(?!\w)"), "número"),
)

_TERMS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?i)\bF-?DC[\s_-]?124\b"), "efe de ce ciento veinticuatro"),
    (re.compile(r"(?i)\bF-?DC[\s_-]?125\b"), "efe de ce ciento veinticinco"),
    (re.compile(r"(?i)\bF-?DC\b"), "efe de ce"),
    (re.compile(r"(?i)\bTuto\s*IA\b"), "Tuto í a"),
    (re.compile(r"\bAURA\b"), "Aura"),
    (re.compile(r"(?i)\bGRIIS\b"), "Gris"),
    (re.compile(r"\bUTS\b"), "u te ese"),
    (re.compile(r"\bPLN\b"), "pe ele ene"),
    (re.compile(r"\bLLMs\b"), "ele ele emes"),
    (re.compile(r"\bLLM\b"), "ele ele eme"),
    (re.compile(r"\bIA\b"), "í a"),
    (re.compile(r"\bFCNI\b"), "efe ce ene i"),
    (re.compile(r"\bPDF\b"), "pe de efe"),
)


def _int_to_spanish(value: int) -> str:
    if value < 30:
        return _UNITS_0_TO_29[value]
    tens, unit = divmod(value, 10)
    if unit == 0:
        return _TENS[tens]
    return f"{_TENS[tens]} y {_UNITS_0_TO_29[unit]}"


def _spell_decimal(int_str: str, dec_str: str | None) -> str:
    whole = _int_to_spanish(int(int_str))
    if dec_str is None or set(dec_str) == {"0"}:
        return whole
    if dec_str.startswith("0"):
        return f"{whole} coma cero {_int_to_spanish(int(dec_str))}"
    trimmed = dec_str.rstrip("0")
    return f"{whole} coma {_int_to_spanish(int(trimmed))}"


def _strip_markdown(text: str) -> str:
    cleaned = re.sub(r"```[^\n]*\n([\s\S]*?)```", lambda m: m.group(1).strip(), text)
    cleaned = re.sub(r"```([\s\S]*?)```", r"\1", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
    cleaned = re.sub(r"(?m)^\s*#{1,6}\s+", "", cleaned)
    cleaned = re.sub(r"(?m)^\s*>\s*", "", cleaned)
    cleaned = re.sub(r"(?m)^\s*[-*•]\s+", "", cleaned)
    cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
    cleaned = re.sub(r"__([^_]+)__", r"\1", cleaned)
    cleaned = re.sub(r"~~([^~]+)~~", r"\1", cleaned)
    cleaned = re.sub(r"\*([^*]+)\*", r"\1", cleaned)
    cleaned = re.sub(r"(?<!\w)_([^_]+)_(?!\w)", r"\1", cleaned)
    cleaned = re.sub(r"\s*[·|]\s*", ", ", cleaned)
    return _join_lines_naturally(cleaned)


def _join_lines_naturally(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return ""
    joined: list[str] = [lines[0]]
    for line in lines[1:]:
        prev = joined[-1]
        sep = " " if prev[-1] in ".?!,;:" else ". "
        joined.append(f"{sep}{line}")
    return "".join(joined)


def _normalize_numbers(text: str) -> str:
    def _replace_ratio(match: re.Match[str]) -> str:
        left = _spell_decimal(match.group(1), match.group(2))
        right = _spell_decimal(match.group(3), match.group(4))
        return f"{left} sobre {right}"

    def _replace_decimal(match: re.Match[str]) -> str:
        return _spell_decimal(match.group(1), match.group(2))

    result = _GRADE_RATIO_RE.sub(_replace_ratio, text)
    return _DECIMAL_RE.sub(_replace_decimal, result)


def _expand_abbreviations(text: str) -> str:
    result = text
    for pattern, replacement in _ABBREVIATIONS:
        result = pattern.sub(replacement, result)
    return result


def _normalize_terms(text: str) -> str:
    result = text
    for pattern, replacement in _TERMS:
        result = pattern.sub(replacement, result)
    return result


def _clean_spacing(text: str) -> str:
    collapsed = re.sub(r"[ \t]+", " ", text)
    collapsed = re.sub(r"\s+([,.;:?!])", r"\1", collapsed)
    collapsed = re.sub(r"(?<!\.)\.\.(?!\.)", ".", collapsed)
    return collapsed.strip()


def normalize_speech_text(text: str) -> str:
    """Normaliza un enunciado de AURA únicamente para su síntesis de voz (TTS)."""
    if not text or not text.strip():
        return ""
    normalized = _strip_markdown(text)
    normalized = _normalize_numbers(normalized)
    normalized = _expand_abbreviations(normalized)
    normalized = _normalize_terms(normalized)
    return _clean_spacing(normalized)

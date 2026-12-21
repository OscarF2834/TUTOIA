"""Prueba de paridad exacta entre guiones autorizados de Backend V2 y Frontend V2."""
from pathlib import Path
import re

from app.domain.strategies.aura_v2_script_policy import (
    V2ScriptId,
    render_authorized_v2_script,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
FRONTEND_SCRIPTS_PATH = REPO_ROOT / "frontend" / "src" / "domain" / "rules" / "auraV2Scripts.ts"


def _extract_ts_static_scripts(source: str) -> dict[str, str]:
    block_match = re.search(
        r"export const AURA_V2_STATIC_SCRIPTS[^=]*=\s*\{(?P<body>.*?)\n\};",
        source,
        re.DOTALL,
    )
    assert block_match is not None, "No se encontró AURA_V2_STATIC_SCRIPTS en auraV2Scripts.ts"
    body = block_match.group("body")

    result: dict[str, str] = {}
    for entry in re.finditer(r"^\s*([A-Z0-9_]+):\s*(.+?),\s*$", body, re.MULTILINE | re.DOTALL):
        key = entry.group(1)
        expr = entry.group(2)
        parts = re.findall(r'"((?:\\.|[^"\\])*)"', expr)
        result[key] = "".join(parts)
    return result


def test_frontend_static_scripts_match_backend_catalog_exactly() -> None:
    source = FRONTEND_SCRIPTS_PATH.read_text(encoding="utf-8")
    ts_scripts = _extract_ts_static_scripts(source)

    expected_static_ids = {
        item.value
        for item in V2ScriptId
        if item not in (V2ScriptId.ANALYSIS_COMPLETED_WITH_METADATA, V2ScriptId.ASK_READY_CONFIRMATION)
    }
    assert set(ts_scripts.keys()) == expected_static_ids

    for script_id in sorted(expected_static_ids):
        _, backend_text = render_authorized_v2_script(script_id)
        assert ts_scripts[script_id] == backend_text, (
            f"Desincronización detectada en guion {script_id}"
        )


def test_frontend_script_ids_union_matches_backend_enum() -> None:
    models_source = (REPO_ROOT / "frontend" / "src" / "domain" / "models" / "auraV2.ts").read_text(
        encoding="utf-8"
    )
    union_match = re.search(
        r"export type AuraV2ScriptId\s*=\s*(?P<body>.*?);",
        models_source,
        re.DOTALL,
    )
    assert union_match is not None
    ts_ids = set(re.findall(r'"([A-Z0-9_]+)"', union_match.group("body")))
    backend_ids = {item.value for item in V2ScriptId}
    assert ts_ids == backend_ids

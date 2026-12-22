# TutoIA V2 — Informe de Corrección Puntual Fase 5.1.3

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `8d14f53`
- **Estado:** Implementado y verificado localmente (sin commit ni push).

## 1. Problema resuelto

Una planificación IA activa que superaba `V2_SESSION_PREPARING_TTL_SECONDS` podía ser reclamada como expirada por un `POST` concurrente, provocando una segunda planificación y devolviendo un `session_id` inexistente al finalizar el primer hilo.

## 2. Solución implementada

- **Heartbeat periódico aislado por sesión DB:** [v2_container_wiring.py](file:///c:/laragon/www/TUTOIA/backend/app/core/v2_container_wiring.py) provee `_make_preparing_heartbeat(session_factory)` que renueva periódicamente la reserva `PREPARING` (`touch_preparing_reservation`) cada `min(10s, max(0.01s, TTL / 3))` en un hilo daemon dedicado mientras el planificador siga activo, deteniéndolo limpiamente en `finally` antes de finalizar. Ante una caída del proceso, el hilo muere con él y la reserva expira y se recupera automáticamente tras el TTL.
- **Finalización atómica verificando propiedad:** [sqlalchemy_defense_repository.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py) implementa `finalize_preparing_session` mediante un `UPDATE` condicional atómico (`id`, `experience_version = 'v2'`, `state = 'PREPARING'`). Si la reserva se perdió (`updated == 0`), [create_v2_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/create_v2_defense_session.py) revierte la transacción y devuelve la sesión ganadora real en BD (o `409 Conflict`), evitando devolver IDs inexistentes.

## 3. Verificación

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **155 passed (100%)** (sin Gemini real).
- Nueva regresión concurrente en [test_aura_v2_sessions_resilience.py](file:///c:/laragon/www/TUTOIA/backend/tests/integration/test_aura_v2_sessions_resilience.py) (`test_slow_planning_exceeding_ttl_is_kept_alive_by_heartbeat_and_never_duplicates`): planificación de `0.28s` con TTL `0.08s` y segundo `POST` a los `0.14s` → **1 sola planificación**, **mismo `session_id`** (`201` + `200`) y `GET /api/v2/aura/sessions/{id}` válido (`200`, `AURA_SPEAKING`, 3 preguntas).
- Sin cambios en frontend, sin nuevas dependencias, sin commit ni push.

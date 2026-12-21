# TutoIA V2 — Informe de Implementación de Fase 4.1

> **Rama:** `feat/tutoia-v2` (`dev` y `main` intactas en `f1a9f7b1`)  
> **Commit de cierre Fase 3 / 3.1:** `543ac505d6333255310748e58f0958a1aa77c71d` (`543ac50`, `25` archivos; excluidos `README.md` y `docs/resumen-proyecto.md`)  
> **Estado de Fase 4.1:** Implementada sin commit (en espera de aprobación)

## 1. Configuración vocal exclusiva de V2
- **Voz / parámetros:** `es-CO-SalomeNeural`, `rate="+5%"`, `pitch="+0Hz"` fijados en `backend/app/core/v2_container_wiring.py`.
- **Respaldo y costos:** Gemini TTS permanece deshabilitado por defecto (`V2_ENABLE_GEMINI_TTS_FALLBACK=False`); respaldo activo en Web Speech API. Sin FFmpeg ni recorte de silencios.
- **Normalización fonética separada (sin tocar V0/V1):** `TutoIA → Tutoía`, `AURA → Aura`, `F-DC-125 → efe de ce, ciento veinticinco` en `v2_speech_normalizer.py`.
- **Guion actualizado (`REQUEST_FDC_125`):** *"¡Perfecto! Para comenzar, me gustaría conocer tu proyecto. Por favor, comparte conmigo tu documento F-DC-125."* (sincronizado en backend y frontend).

## 2. Archivos creados y modificados en Fase 4.1
| Archivo | Tipo | Propósito |
| :--- | :--- | :--- |
| `backend/app/domain/services/v2_speech_normalizer.py` | Creado | Reglas fonéticas exclusivas de V2 delegando al normalizador base. |
| `backend/app/core/v2_container_wiring.py` | Modificado | Fija `V2_EDGE_TTS_RATE="+5%"`, `V2_EDGE_TTS_PITCH="+0Hz"` y normalizador V2. |
| `backend/app/domain/strategies/aura_v2_script_policy.py` | Modificado | Actualiza texto autorizado `REQUEST_FDC_125`. |
| `backend/tests/unit/test_aura_v2_speech.py` | Modificado | Verifica normalización V2 y parámetros `+5%` / `+0Hz`. |
| `backend/tests/integration/test_aura_v2_router.py` | Modificado | Verifica `rate`, `pitch` y `Tutoía` en integración HTTP. |
| `frontend/src/domain/models/auraV2.ts` | Modificado | Añade etapas de documento y `AuraV2SelectedDocument`. |
| `frontend/src/domain/rules/auraV2Scripts.ts` | Modificado | Actualiza espejo `REQUEST_FDC_125`. |
| `frontend/src/domain/states/auraV2StateMachine.ts` | Modificado (`196` líneas) | Estados `REQUESTING_DOCUMENT`, `AWAITING_DOCUMENT`, `DOCUMENT_SELECTED`, `DOCUMENT_ERROR`, `DOCUMENT_READY_FOR_ANALYSIS`. |
| `frontend/src/presentation/components/features/v2/AuraV2UploadStage.tsx` | Creado (`193` líneas) | Carga minimalista drag & drop / selector, reutiliza `fdcFileRules.ts` (`PDF`/`DOCX`, `20 MB`), muestra nombre/tamaño/extensión, quitar/reemplazar y botón *"Iniciar análisis"*. |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | Modificado (`223` líneas) | Cancela locución previa, reproduce `REQUEST_FDC_125`, gestiona selección/validación/limpieza y retorno. |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | Modificado | Integra `AuraV2UploadStage` debajo de la esfera con controles accesibles visibles. |
| `frontend/tests/run_v2_tests.mjs` | Modificado | Agrega pruebas de máquina de estados 4.1 y validación reutilizada de `fdcFileRules.ts`. |

## 3. Resultados reales de pruebas
- **`npm run test:v2`:** `PASS` (`auraV2StateMachine` bienvenida + 4.1, `fdcFileRules` PDF/DOCX/inválidos/0 bytes/límite 20 MB, `AuraV2VoiceController` dedup/autoplay/fallback/abort/dispose).
- **`npx tsc --noEmit`:** `TSC_OK` (`0` errores).
- **`npm run build`:** Exitoso en `9.59 s` (`index.css` `50.14 kB`, `index.js` `342.02 kB` / `104.49 kB` gzip).
- **`pytest backend/tests -q`:** **`128/128` aprobadas (`0` fallos)**, incluyendo paridad exacta backend/frontend y regresión V0/V1. Sin consumo de Gemini.

## 4. Limitaciones
- La validación de esta fase ocurre en cliente (`fdcFileRules.ts`); la validación autoritativa binaria/estructural permanece en el backend (Módulo 1).
- El botón *"Iniciar análisis"* deja el documento en `DOCUMENT_READY_FOR_ANALYSIS` e informa explícitamente que Gemini/SSE se habilitarán en la **fase 4.2** (sin simular análisis, resultados ni progreso).
- No se solicitan permisos de micrófono en esta etapa.

## 5. Preparación para SSE (Fase 4.2)
- `selectedDocument.file` está listo en `useAuraV2Experience.ts` para enviarse mediante `FormData` hacia un futuro `POST /api/v2/aura/fdc/upload-stream` (`text/event-stream`) sobre el pipeline *Chain of Responsibility* de Módulo 1.
- La esfera y la máquina de estados ya distinguen `"Preparando voz"` de análisis real, y `AuraV2VoiceController` soporta cancelación con `AbortController` para cortar locuciones de estado al recibir el evento SSE `completed`.
- Los guiones `ANALYSIS_STARTED`, `ANALYSIS_REVIEWING_OBJECTIVES`, `ANALYSIS_REVIEWING_METHODOLOGY` y `ANALYSIS_COMPLETED_WITH_METADATA` ya están autorizados y sincronizados.

# TutoIA V2 — Informe de Validación y Cierre de Fase 3.1

> **Rama activa:** `feat/tutoia-v2` (sin push, sin merge; `dev` y `main` intactas en `f1a9f7b1`)  
> **Base backend confirmada:** `395379d1198f7293ae63ff2b0d772780d29f6af8`  
> **Nuevas dependencias instaladas:** Ninguna (`0` paquetes añadidos)

---

## 1. Correcciones realizadas

1. **Separación cohesiva de `TutoiaApiFacade.ts` (`276` → `202` líneas):**
   - Se extrajo la comunicación HTTP de V2 a `frontend/src/infrastructure/api/auraV2ApiClient.ts` (`22` líneas).
   - Se extrajo la comunicación HTTP de Módulo 3B a `frontend/src/infrastructure/api/validationApiClient.ts` (`93` líneas).
   - `TutoiaApiFacade.ts` conserva íntegramente todos sus contratos públicos (`IFdcApiPort`, `IDefenseApi`, `IValidationApi`, `IAuraV2ApiPort`) y compatibilidad total con V0/V1 sin compactación artificial.
2. **Pruebas reproducibles almacenadas en el repositorio:**
   - Se creó `frontend/tests/run_v2_tests.mjs` (reutiliza Node.js y el `esbuild` ya instalado con Vite; cero dependencias nuevas).
   - Se añadió el script `"test:v2": "node tests/run_v2_tests.mjs"` en `frontend/package.json`.
3. **Ajuste responsive detectado en captura real móvil (`360×740`):**
   - `AuraV2Shell.tsx`: `whitespace-nowrap shrink-0` en el botón *"Volver a V1"* (evita salto en 2 líneas) y ajuste de padding vertical (`py-5 sm:px-6 md:py-8`).
   - `AuraV2Sphere.tsx`: ajuste de escala del canvas (`h-56 w-56 sm:h-72 sm:w-72 md:h-80 md:w-80`) para encuadrar mejor la esfera y controles en pantallas de `360×740`.

---

## 2. Pruebas ejecutadas y resultados

| Verificación | Comando | Resultado real |
| :--- | :--- | :--- |
| **Pruebas unitarias V2 frontend** | `cd frontend && npm run test:v2` | **`PASS`**: `auraV2StateMachine` (`10/10` aserciones) y `AuraV2VoiceController` (deduplicación, autoplay, fallback, abort y `dispose()` idempotente). |
| **TypeScript estricto** | `cd frontend && npx tsc --noEmit` | **`TSC_OK`** (`0` errores). |
| **Build de producción Vite** | `cd frontend && npm run build` | **Exitoso en `6.58 s`** (`index.html` `0.97 kB`, CSS `48.73 kB` / `10.34 kB` gzip, JS `333.79 kB` / `102.77 kB` gzip). |
| **Validación en navegador real (`http://localhost:5173/#/v2`)** | Subagente de navegador (`1366×768`, `768×1024`, `360×740`) | **Verificado:** esfera oscura renderizada, subtítulo `WELCOME_INTRO` visible, controles `Audio activo`/`Silenciado`, `Repetir` y `Continuar` operativos, transición a espera Etapa 2 sin carga ni solicitud de micrófono, retorno íntegro a V1 (`#/fdc`) y reentrada limpia sin vistas duplicadas. Fallback automático a `Voz local navegador` confirmado. |

---

## 3. Captura real verificada

- **Vista móvil `360×740` verificada por el host:** `C:/Users/Ans_s/.gemini/antigravity/brain/e81fffa1-395d-4e89-8ac7-552c6913bb76/browser_evidence/812d8b7a-5176-45a5-93cf-f4a0f4566054/final_step_14.png`
- Observaciones aplicadas: la esfera central y el tema oscuro futurista se ven limpios y sobrios; tras la captura se corrigió el salto de línea de *"Volver a V1"* y el padding vertical en `360px`. *(El ajuste CSS posterior fue recompilado y verificado por `vite build`, pendiente de re-captura si deseas confirmarlo visualmente).*

---

## 4. Limitaciones y hallazgos pendientes

1. **Puerto `8000` ocupado por un backend pre-V2 durante la prueba en vivo:**
   - El servidor que ya escuchaba en `127.0.0.1:8000` respondió `{"servicio":"Tutoia","version":"0.1.0","motor":"heuristico-local"}` y devolvió `405 Method Not Allowed` para `POST /api/v2/aura/speech` (ruta inexistente en ese proceso previo).
   - No se detuvo dicho proceso para evitar interrumpir servicios externos del usuario; por ello, la prueba en navegador validó el **respaldo real a Web Speech API** (`Voz local navegador`), pero **aún falta probar acústicamente `es-CO-SalomeNeural` en vivo** contra el backend de esta rama.
2. **Doble petición en `useEffect` bajo React 18 StrictMode (solo desarrollo):**
   - En modo dev (`npm run dev`), React StrictMode ejecuta montaje → limpieza (aborta petición #1) → remontaje (dispara petición #2). En el build de producción esto no ocurre.

### Pasos exactos para probar Edge TTS en vivo manualmente
1. Detén el proceso antiguo que ocupa el puerto `8000` (el que devolvió `version: 0.1.0`).
2. Levanta el backend de `feat/tutoia-v2`:
   ```powershell
   .\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
   ```
3. Levanta el frontend:
   ```powershell
   cd frontend
   npm run dev -- --port 5173
   ```
4. Abre `http://localhost:5173/#/v2` y confirma:
   - `POST /api/v2/aura/speech` retorna `200 OK` con `X-Tutoia-Tts-Model: edge-tts:es-CO-SalomeNeural`.
   - Badge inferior muestra **`Voz neuronal · es-CO`** (y la esfera reacciona al audio real).
   - Si el navegador bloquea autoplay, aparece **"Activar voz de AURA"** y reproduce al hacer clic.
   - Botón **Continuar** cancela la locución y muestra *"Etapa 2 preparada · Documento F-DC-125"*.

---

## 5. Estado de Git

- **Rama actual:** `feat/tutoia-v2`.
- **`dev` y `main`:** intactas en `f1a9f7b1ea462f907576683008004a7843320079`.
- **Commit de Fase 3 y 3.1:** **en espera de tu aprobación**, conforme a la regla de esperar confirmación cuando falta validar la reproducción acústica real de Edge TTS contra el backend actualizado en puerto `8000`.
- **Archivos preexistentes ajenos excluidos e intactos:** `README.md` y `docs/resumen-proyecto.md`.

---

## 6. Preparación para la Fase 4

El núcleo frontend de V2 (`TutoiaApiFacade` `≤ 250` líneas, pruebas reproducibles `npm run test:v2`, build limpio, UI oscura responsive, respaldo Web Speech y transición limpia a espera de documento) está **listo y estabilizado**.

Una vez confirmes la prueba acústica real de Edge TTS en puerto `8000` (y autorices el commit de Fase 3 + 3.1 en `feat/tutoia-v2`), estaremos listos para iniciar la **Fase 4** (carga F-DC-125 y streaming SSE real de progreso).

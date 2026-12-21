# TutoIA V2 — Informe de Implementación de Fase 3: Núcleo Frontend Independiente y Etapa 1

> **Proyecto:** TutoIA — Plataforma de sustentación académica inteligente (UTS · 2026)  
> **Rama de trabajo:** `feat/tutoia-v2` (aislada de `dev` y `main`, sin push ni merge)  
> **Commit de estabilización del backend V2 (Fases 1, 2 y 2.1):** `395379d1198f7293ae63ff2b0d772780d29f6af8` (`395379d`)  
> **Nuevas dependencias instaladas:** Ninguna (`0` paquetes añadidos; solo Canvas 2D y Tailwind/CSS existentes)

---

## 1. Estado final de Git

| Referencia | Commit SHA | Estado |
| :--- | :--- | :--- |
| `refs/heads/dev` | `f1a9f7b1ea462f907576683008004a7843320079` | **Intacta** (sin commits, sin merge, sin reset) |
| `refs/heads/main` | `f1a9f7b1ea462f907576683008004a7843320079` | **Intacta** |
| `refs/heads/feat/tutoia-v2` | `395379d1198f7293ae63ff2b0d772780d29f6af8` | Rama activa con commit de backend V2 + cambios de Fase 3 sin confirmar |

### Commit del backend estabilizado
- **SHA:** `395379d1198f7293ae63ff2b0d772780d29f6af8`
- **Mensaje:** `feat(v2): add stabilized backend base and restricted conversational TTS (phases 1, 2, 2.1)`
- **Contenido:** `28` archivos de V2 (`backend/` + `docs/v2-*`), excluyendo expresamente `README.md` y `docs/resumen-proyecto.md` (cambios preexistentes ajenos a V2).

### Cambios de Fase 3 en árbol de trabajo (`feat/tutoia-v2`)
- **Modificados (V2):** `docs/reglas/04-diseno-frontend-academico.md`, `frontend/src/App.jsx`, `frontend/src/infrastructure/api/TutoiaApiFacade.ts`.
- **Nuevos (V2):** `13` archivos de código frontend + `1` prueba automatizada de paridad backend/frontend (`backend/tests/unit/test_aura_v2_script_parity.py`) + este informe.
- **Excluidos / intactos:** `README.md`, `docs/resumen-proyecto.md`, estilos globales de V0/V1 (`styles.css`, `tailwind.css`), componentes de `components/ui/`, y `AuraAudioPlayerAdapter.ts`.

---

## 2. Arquitectura frontend implementada

Se respetó estrictamente Clean Architecture (`domain/` → `infrastructure/` → `presentation/`), SOLID, SRP y tipado estricto TypeScript (`strict: true`, cero `any`):

```text
frontend/src/
├── domain/
│   ├── models/auraV2.ts                        # Contratos puros, 6 estados visuales, etapas y telemetría
│   ├── ports/auraV2ApiPort.ts                  # Puerto IAuraV2ApiPort
│   ├── rules/auraV2Scripts.ts                  # Guiones espejo sincronizados + etiquetas visuales
│   └── states/auraV2StateMachine.ts            # Patrón State puro para el flujo Etapa 1 -> espera Etapa 2
├── infrastructure/
│   ├── api/TutoiaApiFacade.ts                  # synthesizeV2Speech(scriptId, params, signal)
│   └── audio/
│       ├── browserVoiceProbe.ts                # Reutiliza spanishVoiceSelector y detecta localService
│       ├── auraV2PlaybackEngine.ts             # Motor Web Audio API (AnalyserNode 32 bandas) + Web Speech fallback
│       └── AuraV2VoiceController.ts            # AbortController, deduplicación de precarga, mute y dispose() idempotente
└── presentation/
    ├── utils/auraV2SphereRenderer.ts           # Renderizador Canvas 2D puro para los 6 estados visuales
    ├── components/features/v2/
    │   ├── AuraV2Shell.tsx                     # Shell oscuro futurista sobrio responsive + retorno a V1
    │   ├── AuraV2Sphere.tsx                    # Canvas reactivo a refs (0 re-renders/frame), visibilitychange y reduced-motion
    │   ├── AuraV2ControlDock.tsx               # Controles accesibles: silenciar/activar audio, repetir e insignia de motor
    │   └── AuraV2WelcomeStage.tsx              # Etapa 1: texto accesible, bloqueo autoplay, Continuar y espera Etapa 2
    ├── hooks/useAuraV2Experience.ts            # Orquestador hook: State Machine + VoiceController + telemetryRef
    └── pages/AuraV2Page.tsx                    # Vista contenedora delgada para ruta independiente #/v2
```

### Decisión técnica sobre reutilización de audio
- Se reutilizó directamente `pickSpanishFemaleVoice` de `frontend/src/infrastructure/audio/spanishVoiceSelector.ts` (en `browserVoiceProbe.ts`) y `requestBlobWithHeaders` de `httpClient.ts` (a través de `TutoiaApiFacade.synthesizeV2Speech`).
- Se dejó **`AuraAudioPlayerAdapter.ts` (V1) 100 % sin modificar** porque mantiene un `AudioContext` global persistente diseñado para V1; `AuraV2VoiceController` gestiona su propio `AudioContext` desechable para garantizar `ctx.close()` real al desmontar `#/v2`, soporte de `AbortController`, inspección de `SpeechSynthesisVoice.localService` y deduplicación de precarga en vuelo.

### Sincronización garantizada de guiones Backend ↔ Frontend
- Los textos estáticos y la unión `AuraV2ScriptId` de `auraV2Scripts.ts` y `auraV2.ts` están auditados automáticamente por `backend/tests/unit/test_aura_v2_script_parity.py`, que compara carácter por carácter contra `backend/app/domain/strategies/aura_v2_script_policy.py`.

---

## 3. Archivos creados y modificados

| Archivo | Líneas | Tipo | Rol |
| :--- | :---: | :--- | :--- |
| `docs/reglas/04-diseno-frontend-academico.md` | 103 | Modificado | Adenda de alcance visual V2 (Sección 5) documentada antes de escribir estilos oscuros. |
| `frontend/src/App.jsx` | 150 | Modificado | Ruta independiente `#/v2` sin barra clara de V1 y botón de acceso discreto *"TutoIA V2 · AURA"*. |
| `frontend/src/infrastructure/api/TutoiaApiFacade.ts` | 276 *(249 previos)* | Modificado | Implementa `IAuraV2ApiPort.synthesizeV2Speech(scriptId, params, signal)`. |
| `frontend/src/domain/models/auraV2.ts` | 76 | Creado | Tipos y constantes de dominio V2. |
| `frontend/src/domain/ports/auraV2ApiPort.ts` | 9 | Creado | Contrato de puerto `IAuraV2ApiPort`. |
| `frontend/src/domain/rules/auraV2Scripts.ts` | 79 | Creado | Catálogo espejo de guiones y etiquetas de los 6 estados visuales. |
| `frontend/src/domain/states/auraV2StateMachine.ts` | 133 | Creado | Máquina de estados pura para Etapa 1 y transición hacia `AWAITING_DOCUMENT`. |
| `frontend/src/infrastructure/audio/browserVoiceProbe.ts` | 33 | Creado | Sondaje de voces `es-*` reutilizando `spanishVoiceSelector.ts` con bandera `localService`. |
| `frontend/src/infrastructure/audio/auraV2PlaybackEngine.ts` | 192 | Creado | Reproducción Web Audio API + respaldo Web Speech API y limpieza de nodos. |
| `frontend/src/infrastructure/audio/AuraV2VoiceController.ts` | 189 | Creado | Controlador cancelable con precarga única deduplicada y `dispose()` idempotente. |
| `frontend/src/presentation/utils/auraV2SphereRenderer.ts` | 236 | Creado | Motor Canvas 2D con 6 estados visuales, anillos orbitales, partículas y ondas reales. |
| `frontend/src/presentation/components/features/v2/AuraV2Shell.tsx` | 60 | Creado | Marco oscuro minimalista responsive con navegación de retorno a `#/fdc`. |
| `frontend/src/presentation/components/features/v2/AuraV2Sphere.tsx` | 125 | Creado | Componente Canvas con `visibilitychange`, `prefers-reduced-motion` y limpieza `rafId`. |
| `frontend/src/presentation/components/features/v2/AuraV2ControlDock.tsx` | 69 | Creado | Barra accesible de silencio/audio, repetir e indicador del motor de voz activo. |
| `frontend/src/presentation/components/features/v2/AuraV2WelcomeStage.tsx` | 96 | Creado | Etapa 1 (texto accesible, bloqueo de autoplay, botón Continuar) y estado de espera Etapa 2. |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | 143 | Creado | Hook orquestador desacoplado de renders de Canvas por frame. |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | 50 | Creado | Orquestador delgado de la ruta `#/v2`. |
| `backend/tests/unit/test_aura_v2_script_parity.py` | 62 | Creado | Verificación automática de paridad exacta entre guiones Backend V2 y Frontend V2. |

*(Todos los archivos creados y refactorizados de Fase 3 se mantienen `<= 250` líneas sin compactación artificial.)*

---

## 4. Patrones de diseño utilizados

- **State (`auraV2StateMachine.ts`):** Transiciones deterministas y puras entre `WELCOME_IDLE`, `WELCOME_PREPARING_SPEECH`, `WELCOME_AUTOPLAY_BLOCKED`, `WELCOME_SPEAKING`, `WELCOME_READY` y `AWAITING_DOCUMENT`, derivando de forma unívoca el estado visual de la esfera.
- **Facade (`TutoiaApiFacade.ts`):** Único punto HTTP del frontend para consumir `POST /api/v2/aura/speech` con soporte de `AbortSignal`.
- **Adapter (`AuraV2VoiceController.ts` + `auraV2PlaybackEngine.ts` + `browserVoiceProbe.ts`):** Encapsula Web Audio API y Web Speech API detrás de una interfaz desacoplada de React.
- **Single Source / Contract Guard (`test_aura_v2_script_parity.py`):** Previene deriva silenciosa entre los guiones del backend y los textos de respaldo del cliente.

---

## 5. Los 6 estados visuales implementados en la esfera AURA

| Estado visual | Paleta y comportamiento Canvas 2D | Regla de veracidad |
| :--- | :--- | :--- |
| **`bienvenida`** | Azul / cian suave (`#38bdf8` / `#22d3ee`), pulsación orgánica lenta y anillos orbitales en reposo. | Activo en espera inicial, bloqueo autoplay, fin de presentación y espera Etapa 2. |
| **`hablando`** | Cian luminoso (`#22d3ee`), corona radial de 32 bandas y núcleo reactivos a `AnalyserNode`. | Solo escala con `telemetry.source === "output"` real. |
| **`escuchando`** | Esmeralda UTS (`#10b981` / `#34d399`), reacción orgánica a energía del micrófono. | **No se activa en Fase 3**; solo reaccionará cuando `telemetry.source === "microphone"` sea real en fases posteriores. |
| **`analizando`** | Índigo / cielo (`#6366f1` / `#0ea5e9`), rotación orbital acelerada y arco de barrido. | Usado en Etapa 1 únicamente mientras se descarga realmente la voz desde `/api/v2/aura/speech`. |
| **`evaluando`** | Ámbar / índigo (`#f59e0b` / `#818cf8`), pulso rítmico diferenciado de razonamiento académico. | Implementado visualmente en renderer; no activa lógica evaluativa hasta Fase 5. |
| **`finalizado`** | Verde azulado estable (`#14b8a6` / `#0ea5e9`), transición reposada y limpia. | Implementado visualmente en renderer; se enlazará al cierre en Fase 5. |

---

## 6. Capturas reales de la interfaz

> **Transparencia de entorno:** En esta sesión de terminal no se ejecutó el subagente de navegador interactivo sobre el servidor en vivo, por lo que **no se adjuntan capturas de pantalla PNG** para no fabricar ni simular evidencia visual. La compilación del bundle (`vite build`), el tipado estricto (`tsc --noEmit`), la lógica de estados, el controlador de voz y la paridad backend/frontend sí fueron verificados mediante ejecución real. La inspección visual interactiva de `#/v2` y la captura en vivo en desktop/móvil pueden realizarse en el siguiente paso arrancando el dev server.

---

## 7. Resultados de pruebas y compilación

| Verificación | Comando / Método | Resultado real |
| :--- | :--- | :--- |
| **TypeScript estricto** | `cd frontend; npx tsc --noEmit` | **`TSC_OK` (0 errores)** |
| **Build de producción Vite** | `cd frontend; npm run build` | **Exitoso en `6.59 s`** (`2238` módulos) |
| **Pruebas unitarias de `auraV2StateMachine.ts`** | Compilado con `esbuild` y ejecutado en Node.js | **`10/10` aserciones aprobadas** (`WELCOME_IDLE`, bloqueo de `CONTINUE` previo, `REQUEST_WELCOME_SPEECH`, `AUTOPLAY_BLOCKED`, `SPEECH_STARTED`, `CONTINUE`, `BACK_TO_WELCOME`, `SPEECH_FAILED`) |
| **Pruebas unitarias de `AuraV2VoiceController.ts`** | Compilado con `esbuild` y ejecutado en Node.js con dobles de Web Audio / Web Speech | **Aprobadas:** deduplicación exacta de precarga (`preload + playScript = 1` llamada HTTP), detección `blocked` por autoplay, respaldo `browser` con `isLocalBrowserVoice: true`, cancelación `AbortController` en `dispose()` y cierre idempotente de `AudioContext` (`closedCount === 1`) |
| **Regresión completa backend + paridad de guiones** | `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q` | **`128/128` aprobadas (`0` fallos)** en `15 s` (`104` V0/V1 + `22` V2 backend + `2` paridad de guiones backend/frontend) |

*(Nota: el repositorio frontend no incluye `vitest`/`jest` en `package.json`; para evitar instalar dependencias innecesarias, las pruebas unitarias de los módulos TypeScript puros se compilaron y ejecutaron con el `esbuild` ya provisto por Vite sobre Node.js.)*

---

## 8. Mediciones de rendimiento y recursos

### 8.1 Tamaño del bundle de producción (`vite build`)
| Artefacto | Tamaño sin comprimir | Tamaño gzip |
| :--- | :---: | :---: |
| `dist/index.html` | `0.97 kB` | `0.58 kB` |
| `dist/assets/index-yQPTwIt8.css` | `48.77 kB` | `10.36 kB` |
| `dist/assets/index-BVUut2Lt.js` | `333.56 kB` | `102.67 kB` |

### 8.2 Optimizaciones de estabilidad implementadas
- **0 re-renders de React por frame de Canvas:** `AuraV2Sphere` lee `telemetryRef.current` y `stateRef.current` dentro del loop `requestAnimationFrame` sin invocar `setState` en cada fotograma.
- **Pausa automática en pestaña oculta:** listener `visibilitychange` detiene `requestAnimationFrame` cuando `document.hidden === true` y lo reanuda limpiamente al regresar.
- **Respeto a `prefers-reduced-motion`:** reduce escala de movimiento y escucha cambios dinámicos con `MediaQueryList`, removiendo todos los listeners al desmontar.
- **Precarga única acotada:** `preloadWelcomeOnce()` reutiliza la promesa en vuelo (`preloadPromise`), elimina el buffer inmediatamente tras reproducirse y se anula con `AbortController` en `dispose()`.
- **Sin solicitud de micrófono en Etapa 1:** `getUserMedia` no se invoca en ningún módulo de Fase 3.

---

## 9. Riesgos y limitaciones pendientes

1. **Verificación visual e interactiva en navegador real:** Falta abrir `#/v2` en un navegador real (Chrome/Edge) contra FastAPI en vivo para validar visualmente los 6 estados, el comportamiento real del *autoplay*, la reproducción acústica real de `es-CO-SalomeNeural` y tomar capturas responsive (`360px`, `768px`, `1366px`).
2. **Disponibilidad de voces locales *offline*:** Aunque `browserVoiceProbe.ts` detecta `localService`, no se garantiza síntesis *offline* si el sistema operativo del usuario no tiene una voz española local instalada; en ese escenario el texto accesible de presentación permanece siempre visible y permite avanzar con *Continuar*.
3. **Pruebas de múltiples ciclos entrada/salida en navegador:** La limpieza de `AudioContext`, `AbortController`, `rafId` y listeners está garantizada en código y verificada en Node.js; falta medir heap JS en DevTools tras múltiples navegaciones `#/v2 ↔ #/fdc`.

---

## 10. Funcionalidades pendientes (fuera de alcance de Fase 3)

- **Fase 4:** Carga y validación de documento F-DC-125 reutilizando Módulo 1, streaming real **SSE** obligatorio de hitos del análisis documental, mensajes hablados sincronizados con eventos reales y confirmación verbal/manual de inicio (Etapas 2, 3 y 4).
- **Fase 5:** Sustentación oral secuencial con interrupción controlada (exactamente **3 preguntas principales** para V2 con contrapreguntas dinámicas y límite configurable), evaluación reutilizando rúbrica y actas PDF/DOCX de Módulo 3 (Etapas 5 y 6).

---

## 11. Recomendaciones para la Fase 4

1. Confirmar si deseas hacer commit de la Fase 3 en `feat/tutoia-v2` (excluyendo `README.md` y `docs/resumen-proyecto.md`) y realizar una inspección visual rápida de `#/v2` con FastAPI + Vite levantados antes de codificar Fase 4.
2. En Fase 4, exponer `POST /api/v2/aura/fdc/upload-stream` (`text/event-stream`) sobre el pipeline real *Chain of Responsibility* de Módulo 1, emitiendo eventos (`validating`, `reading`, `uploading`, `analyzing`, `completed`, `error`) con limpieza garantizada ante desconexión o `AbortController`.
3. Mantener la paridad de `test_aura_v2_script_parity.py` al conectar los guiones dinámicos `ANALYSIS_COMPLETED_WITH_METADATA` y `ASK_READY_CONFIRMATION` con los datos reales extraídos del F-DC-125.

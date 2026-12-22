# Informe técnico: Generación de voz y preguntas de AURA (TutoIA)

Este informe documenta **cómo está funcionando realmente** el sistema de voz y la generación de preguntas de **AURA** en **TutoIA V1 y V2**, con base en la configuración y el código fuente actual del repositorio.

---

## 1. ¿Cómo se genera la voz de AURA: Edge TTS o Gemini?

**Respuesta corta:** En la configuración actual, la voz principal de AURA se genera con **Edge TTS** (Microsoft Edge neuronal, sin API key) **tanto en V1 como en V2**. **Gemini TTS** solo está cableado como respaldo opcional.

### Flujo de síntesis de voz por versión

```mermaid
flowchart LR
    subgraph V1["TutoIA V1 (TTS_PROVIDER=edge en .env)"]
        A1["Texto de AURA"] --> B1["Primario: Edge TTS<br/>(es-CO-GonzaloNeural)"]
        B1 -->|Fallo| C1["Secundario: Gemini TTS<br/>(gemini-3.8-flash-lite-tts / Charon)"]
        C1 -->|Fallo| D1["Navegador: Web Speech API"]
    end

    subgraph V2["TutoIA V2 (costo adicional cero)"]
        A2["Texto de AURA"] --> B2["Primario: Edge TTS<br/>(es-CO-SalomeNeural)"]
        B2 -->|Fallo y opt-in activo| C2["Secundario: Gemini TTS<br/>(deshabilitado por defecto)"]
        C2 -->|Fallo| D2["Navegador: Web Speech API"]
    end
```

### Comparativa exacta (configuración actual)

| Característica | TutoIA V1 | TutoIA V2 |
| :--- | :--- | :--- |
| **Motor primario** | **Edge TTS** (`TTS_PROVIDER=edge` en `backend/.env`) | **Edge TTS** (fijo en código) |
| **Voz primaria** | `es-CO-GonzaloNeural` (`EDGE_TTS_VOICE`) | `es-CO-SalomeNeural` (fija en `V2_PRIMARY_COLOMBIAN_VOICE`) |
| **Parámetros prosódicos** | Configurables (`EDGE_TTS_RATE`, `EDGE_TTS_PITCH`) | `rate="+5%"`, `pitch="+0Hz"` |
| **Motor secundario (respaldo)** | **Gemini TTS** (`gemini-3.8-flash-lite-tts` → fallback `gemini-2.5-flash-preview-tts`, voz `Charon`) | **Deshabilitado por defecto** (`V2_ENABLE_GEMINI_TTS_FALLBACK=False`) |
| **Respaldo en el cliente** | Web Speech API del navegador | Web Speech API del navegador |
| **Archivo de ensamblaje** | [v1_adapter_builders.py](../backend/app/core/v1_adapter_builders.py#L108-L145) | [v2_container_wiring.py](../backend/app/core/v2_container_wiring.py#L27-L86) |
| **Adaptadores** | [edge_tts_adapter.py](../backend/app/infrastructure/adapters/edge_tts_adapter.py), [gemini_tts_adapter.py](../backend/app/infrastructure/adapters/gemini_tts_adapter.py) | Mismos adaptadores envueltos en [v2_tts_safety_adapters.py](../backend/app/infrastructure/adapters/v2_tts_safety_adapters.py) |

> **Nota:** Cuando en la interfaz aparece `502 Bad Gateway` en `/api/v2/aura/speech` y cambia a **"Voz local navegador"**, suele deberse a un fallo temporal de red/DNS hacia `speech.platform.bing.com` (por ejemplo, `ClientConnectorDNSError`).

---

## 2. ¿Cómo se generan las preguntas de AURA?

Las preguntas se planifican en **una sola llamada estructurada** al iniciar la sustentación (y se complementan con contrapreguntas durante la evaluación de cada turno):

```mermaid
flowchart TD
    A["Documento FDC analizado<br/>(síntesis + vacíos detectados)"] --> B["Planificador primario:<br/>Google Gemini<br/>(gemini-3.5-flash-lite → respaldo gemini-3.8-flash)"]
    B -->|JSON válido| C["Plan de preguntas guardado en sesión<br/>(V1: 4 preguntas · V2: 3 preguntas)"]
    B -->|Error / 503 saturado| D["Respaldo local determinista:<br/>HeuristicDefenseDialogAdapter /<br/>HeuristicV2DefensePlannerAdapter"]
    D --> C
    C --> E["En cada turno:<br/>evaluate_turn() califica rúbrica,<br/>crea transition_message y opcionalmente contrapregunta"]
```

### Arquitectura de prompts y motores

| Versión | Cantidad de preguntas base | Motor primario | Respaldo local (si falla Gemini) | Política de ejes |
| :--- | :--- | :--- | :--- | :--- |
| **V1** | **4 preguntas** (índices `0..3`) | `GeminiDefenseDialogAdapter` ([gemini_defense_dialog_adapter.py](../backend/app/infrastructure/adapters/gemini_defense_dialog_adapter.py#L90-L128)) | `HeuristicDefenseDialogAdapter` ([heuristic_defense_dialog_adapter.py](../backend/app/infrastructure/adapters/heuristic_defense_dialog_adapter.py#L59-L103)) | [defense_stage_policy.py](../backend/app/domain/strategies/defense_stage_policy.py#L99-L112) |
| **V2** | **3 preguntas** (índices `0..2`) | `GeminiV2DefensePlannerAdapter` ([v2_defense_planner_adapter.py](../backend/app/infrastructure/adapters/v2_defense_planner_adapter.py#L141-L178)) | `HeuristicV2DefensePlannerAdapter` ([v2_defense_planner_adapter.py](../backend/app/infrastructure/adapters/v2_defense_planner_adapter.py#L44-L107)) | [aura_v2_defense_policy.py](../backend/app/domain/strategies/aura_v2_defense_policy.py#L90-L111) |

En `backend/.env` ambos modos usan:
- `GEMINI_DIALOG_MODEL=gemini-3.5-flash-lite`
- `GEMINI_FALLBACK_MODELS=gemini-3.8-flash`

---

## 3. ¿Por qué las preguntas se repiten o suenan casi iguales entre pruebas?

Tu observación coincide exactamente con el comportamiento del código. Hay **tres causas combinadas**:

### Causa 1 · Respaldo heurístico con texto 100 % fijo
El **primer ejemplo** coincide **palabra por palabra** con la plantilla fija `q1` de `HeuristicV2DefensePlannerAdapter`:

> *"¿Cómo aplicaron la metodología, la arquitectura y las herramientas seleccionadas para cumplir los objetivos del proyecto?"*

Ver en [v2_defense_planner_adapter.py](../backend/app/infrastructure/adapters/v2_defense_planner_adapter.py#L67-L71). Eso significa que en esa prueba **Gemini falló (por ejemplo HTTP 503 por saturación)** y se activó el respaldo local determinista.

### Causa 2 · Prompt del sistema demasiado literal (prescriptivo)
Incluso cuando **sí responde Gemini** (como en el **segundo ejemplo**), la instrucción del eje en [aura_v2_defense_policy.py](../backend/app/domain/strategies/aura_v2_defense_policy.py#L105-L107) es tan específica y redactada en forma de pregunta que el modelo tiende a **parafrasearla casi igual** en lugar de inventar una pregunta anclada a un detalle concreto del proyecto:

```text
0=PROBLEMA_Y_FUNDAMENTACION (menciona brevemente '{project.title}' y pregunta qué problemática real abordaron y qué referentes teóricos o tecnológicos sustentaron su solución);
1=METODOLOGIA_Y_DESARROLLO (indaga cómo aplicaron la metodología, arquitectura, herramientas o fases para cumplir los objetivos del proyecto);
2=RESULTADOS_Y_VALIDACION (indaga qué resultados concretos obtuvieron en pruebas o validación y cómo respaldan las conclusiones del informe).
```

El mismo patrón ocurre en V1 dentro de [defense_stage_policy.py](../backend/app/domain/strategies/defense_stage_policy.py#L107-L110).

### Causa 3 · Duplicación entre `transition_message` y `next_planned_question`
En el segundo ejemplo se ve una repetición dentro del **mismo turno**:

> *"Ahora miremos cómo aplicaron las fases metodológicas, la arquitectura de software y las herramientas tecnológicas para cumplir con los objetivos propuestos en el proyecto. **Cuéntenme cómo aplicaron las fases metodológicas, la arquitectura de software y las herramientas tecnológicas para cumplir con los objetivos propuestos en el proyecto.**"*

Esto pasa porque en `evaluate_turn()` ([gemini_defense_dialog_adapter.py](../backend/app/infrastructure/adapters/gemini_defense_dialog_adapter.py#L140-L143)) se le envía al modelo `siguiente_pregunta_planeada` junto con la regla de generar un `transition_message` afirmativo *sin signos de interrogación*, y después el backend concatena ese mensaje con la siguiente pregunta planeada. Si Gemini "adelanta" el tema de la pregunta en `transition_message`, el usuario escucha la misma idea dos veces seguidas.

---

## 4. Recomendaciones concretas para mejorar la variedad y naturalidad

1. **Hacer los prompts por eje basados en *objetivos de evaluación*, no en *redacción fija*:**
   - En lugar de escribir *"pregunta cómo aplicaron la metodología, arquitectura y herramientas..."*, pedirle a Gemini: *"Formula una pregunta única tomando al menos un elemento concreto de `fases`, `tecnologias` o `vacios_detectados` (ej. un módulo, patrón, métrica o decisión de diseño específica del F-DC-125)."*
2. **Incluir en el prompt las últimas preguntas o un ángulo distinto:**
   - Variar el ángulo según el perfil de jurado (`TECNICO_RIGUROSO` vs. académico) o rotar sub-ángulos dentro del eje (p. ej. arquitectura, decisiones técnicas, trade-offs, riesgos, pruebas funcionales, concordancia).
3. **Evitar la repetición en `transition_message`:**
   - No pasar el texto literal de `siguiente_pregunta_planeada` al generar `transition_message`, o restringirlo estrictamente a reaccionar a la respuesta anterior (máximo 1 frase corta de cierre/acuse de recibo) sin anticipar la pregunta siguiente.
4. **Enriquecer las plantillas del respaldo heurístico (`HeuristicV2DefensePlannerAdapter`):**
   - Si Gemini falla, interpolar fragmentos reales extraídos del documento (`technologies_and_instruments`, `phases_or_stages`, `detected_gaps`) en múltiples variantes de pregunta para que no salga siempre exactamente el mismo texto.
5. **Visibilidad en la UI de qué motor generó la pregunta y la voz:**
   - Mostrar un indicador discreto (`Gemini` vs. `Contingencia local`) en pruebas/desarrollo para distinguir al instante cuándo una pregunta repetitiva viene del fallback heurístico y cuándo viene de Gemini.

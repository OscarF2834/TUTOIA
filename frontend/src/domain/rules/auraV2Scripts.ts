import type { AuraV2ScriptId, AuraV2VisualState } from "@/domain/models/auraV2";

/**
 * Textos espejo sincronizados con:
 * backend/app/domain/strategies/aura_v2_script_policy.py
 *
 * Paridad verificada automáticamente por:
 * backend/tests/unit/test_aura_v2_script_parity.py
 */
export type AuraV2StaticScriptId = Exclude<
  AuraV2ScriptId,
  "ANALYSIS_COMPLETED_WITH_METADATA" | "ASK_READY_CONFIRMATION"
>;

export const AURA_V2_STATIC_SCRIPTS: Readonly<Record<AuraV2StaticScriptId, string>> = {
  WELCOME_INTRO:
    "Hola, te doy la bienvenida a TutoIA de las Unidades Tecnológicas de Santander. " +
    "Soy AURA, tu evaluadora académica para la sustentación de tu trabajo de grado. " +
    "Cuando estés listo, presiona Continuar para comenzar.",
  REQUEST_FDC_125:
    "Para continuar, por favor carga tu informe final en el formato institucional F-DC-125. " +
    "Verificaré su estructura académica antes de preparar nuestra conversación.",
  ANALYSIS_STARTED:
    "Dame un momento mientras analizo tu proyecto y verifico la estructura del formato F-DC-125.",
  ANALYSIS_REVIEWING_OBJECTIVES:
    "Estoy revisando el planteamiento del problema y los objetivos formulados en tu documento.",
  ANALYSIS_REVIEWING_METHODOLOGY:
    "Veo aspectos interesantes en el desarrollo metodológico; estoy contrastando su coherencia.",
  ANALYSIS_COMPLETED_GENERIC:
    "He completado la revisión estructural de tu documento F-DC-125.",
  DEFENSE_STARTING:
    "Perfecto. Demos inicio formal a la sustentación académica. Escucha con atención la primera pregunta.",
  INTERRUPT_ACKNOWLEDGED: "Adelante, te escucho.",
};

export interface AuraV2VisualDescriptor {
  readonly label: string;
  readonly subtitle: string;
}

export const AURA_V2_VISUAL_LABELS: Readonly<Record<AuraV2VisualState, AuraV2VisualDescriptor>> = {
  bienvenida: {
    label: "AURA en espera",
    subtitle: "Lista para iniciar la experiencia conversacional",
  },
  hablando: {
    label: "AURA hablando",
    subtitle: "Reproduciendo respuesta vocal en tiempo real",
  },
  escuchando: {
    label: "Escuchando",
    subtitle: "Reacción activa al audio del micrófono autorizado",
  },
  analizando: {
    label: "Preparando",
    subtitle: "Sincronizando síntesis vocal y flujo conversacional",
  },
  evaluando: {
    label: "Evaluando",
    subtitle: "Procesando razonamiento académico sobre la rúbrica UTS",
  },
  finalizado: {
    label: "Sesión finalizada",
    subtitle: "Cierre estable listo para consultar resultados",
  },
};

export function getAuraV2FallbackText(scriptId: AuraV2ScriptId): string {
  if (scriptId === "ANALYSIS_COMPLETED_WITH_METADATA") {
    return AURA_V2_STATIC_SCRIPTS.ANALYSIS_COMPLETED_GENERIC;
  }
  if (scriptId === "ASK_READY_CONFIRMATION") {
    return (
      "Vamos a realizar una sustentación oral con tres preguntas principales " +
      "sobre el informe F-DC-125. ¿Podemos iniciar la sustentación?"
    );
  }
  return AURA_V2_STATIC_SCRIPTS[scriptId];
}

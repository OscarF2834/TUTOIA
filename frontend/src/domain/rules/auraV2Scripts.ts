import type {
  AuraV2ScriptId,
  AuraV2SseEventType,
  AuraV2VisualState,
} from "@/domain/models/auraV2";
import type { ProjectAuthor } from "@/domain/models/fdc";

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
    "¡Perfecto! Para comenzar, me gustaría conocer tu proyecto. " +
    "Por favor, comparte conmigo tu documento F-DC-125.",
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

export const AURA_V2_SSE_LABELS: Readonly<Record<AuraV2SseEventType, string>> = {
  document_received: "Documento recibido por el servidor",
  validation_started: "Validando formato e integridad del archivo",
  validation_completed: "Estructura F-DC-125 validada",
  extraction_started: "Extrayendo texto legible del documento",
  extraction_completed: "Texto documental extraído",
  analysis_started: "Analizando el documento con el motor de IA",
  analysis_completed: "Análisis documental completado",
  analysis_error: "Se produjo un error durante el análisis",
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
    label: "Analizando documento",
    subtitle: "Procesando hitos reales del formato F-DC-125",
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

export function sanitizeTitleForV2Speech(rawTitle: string | null | undefined): string | null {
  const cleaned = (rawTitle ?? "").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  if (cleaned.length < 4 || cleaned.length > 180) return null;
  if (/(https?:\/\/|www\.|[<>{}`\\])/i.test(cleaned)) return null;
  return cleaned;
}

export function formatAuthorsForV2Speech(
  authors: readonly ProjectAuthor[] | null | undefined,
): string | null {
  if (!authors || authors.length === 0) return null;
  const cleanNames = authors
    .map((a) => a.fullName.replace(/\s+/g, " ").replace(/[0-9<>{}`\\]/g, "").trim())
    .filter((name) => name.length >= 2);
  if (cleanNames.length === 0) return null;
  const joined =
    cleanNames.length === 1
      ? cleanNames[0]
      : cleanNames.length === 2
        ? `${cleanNames[0]} y ${cleanNames[1]}`
        : `${cleanNames.slice(0, -1).join(", ")} y ${cleanNames[cleanNames.length - 1]}`;
  return joined.length <= 120 ? joined : cleanNames[0].slice(0, 120);
}

export function getAuraV2FallbackText(
  scriptId: AuraV2ScriptId,
  params?: Readonly<Record<string, string>>,
): string {
  if (scriptId === "ANALYSIS_COMPLETED_WITH_METADATA") {
    const title = sanitizeTitleForV2Speech(params?.project_title);
    const names = params?.student_names?.trim();
    if (title && names) {
      return `He finalizado la revisión del proyecto titulado ${title}, presentado por ${names}.`;
    }
    if (title) {
      return `He finalizado la revisión del proyecto titulado ${title}.`;
    }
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

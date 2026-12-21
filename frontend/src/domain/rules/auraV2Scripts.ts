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
  document_received: "Documento recibido",
  validation_started: "Verificando formato e integridad del documento",
  validation_completed: "Estructura F-DC-125 verificada",
  extraction_started: "Leyendo contenido del documento",
  extraction_completed: "Lectura documental completada",
  analysis_started: "Analizando tu proyecto",
  analysis_completed: "Análisis completado",
  analysis_error: "No fue posible completar el análisis",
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
    subtitle: "Revisando tu proyecto F-DC-125",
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

// Reglas espejo exactas de backend/app/domain/strategies/aura_v2_script_policy.py
const FORBIDDEN_TOKEN_RE = /(https?:\/\/|www\.|[<>{}`\\]|[\x00-\x1f\x7f])/i;
const VALID_TITLE_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 ,.:;()/'\"-]*$/;
const VALID_NAMES_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ ,.'-]*$/;

export function sanitizeTitleForV2Speech(rawTitle: string | null | undefined): string | null {
  const cleaned = (rawTitle ?? "").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  if (cleaned.length < 4 || cleaned.length > 180) return null;
  if (FORBIDDEN_TOKEN_RE.test(cleaned) || !VALID_TITLE_RE.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeStudentNamesForV2Speech(rawNames: string | null | undefined): string | null {
  const cleaned = (rawNames ?? "").replace(/\s+/g, " ").replace(/^[ .,]+|[ .,]+$/g, "");
  if (cleaned.length < 2 || cleaned.length > 120) return null;
  if (FORBIDDEN_TOKEN_RE.test(cleaned) || !VALID_NAMES_RE.test(cleaned)) return null;
  return cleaned;
}

export function formatAuthorsForV2Speech(
  authors: readonly ProjectAuthor[] | null | undefined,
): string | null {
  if (!authors || authors.length === 0) return null;
  const validNames = authors
    .map((a) => sanitizeStudentNamesForV2Speech(a.fullName))
    .filter((name): name is string => name !== null);
  if (validNames.length === 0) return null;
  const joined =
    validNames.length === 1
      ? validNames[0]
      : validNames.length === 2
        ? `${validNames[0]} y ${validNames[1]}`
        : `${validNames.slice(0, -1).join(", ")} y ${validNames[validNames.length - 1]}`;
  return sanitizeStudentNamesForV2Speech(joined) ?? validNames[0];
}

export function getAuraV2FallbackText(
  scriptId: AuraV2ScriptId,
  params?: Readonly<Record<string, string>>,
): string {
  if (scriptId === "ANALYSIS_COMPLETED_WITH_METADATA") {
    const title = sanitizeTitleForV2Speech(params?.project_title);
    const names = sanitizeStudentNamesForV2Speech(params?.student_names);
    if (title && names) {
      return `He finalizado la revisión del proyecto titulado ${title}, presentado por ${names}.`;
    }
    if (title) {
      return `He finalizado la revisión del proyecto titulado ${title}.`;
    }
    return AURA_V2_STATIC_SCRIPTS.ANALYSIS_COMPLETED_GENERIC;
  }
  if (scriptId === "ASK_READY_CONFIRMATION") {
    const names = sanitizeStudentNamesForV2Speech(params?.student_names);
    if (!names) {
      return (
        "Vamos a realizar una sustentación oral con tres preguntas principales " +
        "sobre el informe F-DC-125. ¿Podemos iniciar la sustentación?"
      );
    }
    const isPlural = names.includes(",") || / y | e /i.test(` ${names} `);
    return isPlural
      ? `${names}, vamos a realizar una sustentación oral con tres preguntas principales sobre su informe F-DC-125. ¿Están preparados para iniciar?`
      : `${names}, vamos a realizar una sustentación oral con tres preguntas principales sobre tu informe F-DC-125. ¿Estás preparado para iniciar?`;
  }
  return AURA_V2_STATIC_SCRIPTS[scriptId];
}

import { CheckCircle2, RotateCcw, Upload } from "lucide-react";

export interface AuraV2DefenseCompletedCardProps {
  projectTitle: string;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
}

/** Cierre textual básico al completar la sustentación (resultados y locución final en 5.4). */
export function AuraV2DefenseCompletedCard({
  projectTitle,
  onNewDocument,
  onBackToWelcome,
}: AuraV2DefenseCompletedCardProps) {
  return (
    <section
      aria-label="Sustentación finalizada"
      className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center"
    >
      <div className="w-full rounded-2xl border border-emerald-400/30 bg-slate-900/65 px-6 py-6 backdrop-blur-md">
        <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-emerald-300">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>Sustentación finalizada</span>
        </div>
        <h2 className="mt-2 text-base font-medium text-slate-100 md:text-lg">{projectTitle}</h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-200">
          Has completado todas las preguntas de tu sustentación oral con AURA.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Tus respuestas quedaron registradas correctamente. La vista detallada de evaluación estará disponible en la siguiente etapa.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onNewDocument}
          className="inline-flex items-center gap-2 rounded-full border border-cyan-300/45 bg-cyan-500/15 px-4 py-2 text-xs font-medium text-cyan-50 transition hover:bg-cyan-400/25"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cargar otro documento</span>
        </button>
        <button
          type="button"
          onClick={onBackToWelcome}
          className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs text-slate-400 transition hover:text-slate-200"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Volver a la bienvenida</span>
        </button>
      </div>
    </section>
  );
}

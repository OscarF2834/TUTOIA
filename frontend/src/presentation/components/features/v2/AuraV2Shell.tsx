import { ArrowLeft, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

export interface AuraV2ShellProps {
  onBackToV1: () => void;
  stageLabel: string;
  children: ReactNode;
}

export function AuraV2Shell({ onBackToV1, stageLabel, children }: AuraV2ShellProps) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-slate-950 text-slate-100 antialiased">
      {/* Iluminación ambiental radial sutil y sobria */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(14,165,233,0.14),rgba(2,6,23,0)_58%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_80%_15%,rgba(99,102,241,0.08),rgba(2,6,23,0)_45%)]"
      />

      <header className="relative z-10 border-b border-slate-800/70 bg-slate-950/80 px-4 py-3 backdrop-blur-md sm:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-semibold tracking-wider text-slate-100">
                AURA <span className="font-normal text-cyan-400">· TutoIA V2</span>
              </span>
              <span className="block text-[11px] text-slate-400">
                Unidades Tecnológicas de Santander
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden rounded-full border border-slate-700/80 bg-slate-900/80 px-3 py-1 text-[11px] font-medium text-slate-300 sm:inline-flex">
              {stageLabel}
            </span>
            <button
              type="button"
              onClick={onBackToV1}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700/80 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Volver a V1</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-3 sm:px-6 md:py-4">
        {children}
      </main>
    </div>
  );
}

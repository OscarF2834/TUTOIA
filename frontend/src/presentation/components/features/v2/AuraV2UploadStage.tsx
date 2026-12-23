import { AlertCircle, ArrowLeft, CheckCircle2, FileText, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import type { AuraV2SelectedDocument, AuraV2Stage } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import { AURA_V2_STATIC_SCRIPTS } from "@/domain/rules/auraV2Scripts";
import {
  ALLOWED_FDC_EXTENSIONS,
  formatFileSize,
  MAX_FDC_FILE_SIZE_MB,
} from "@/domain/rules/fdcFileRules";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";

export interface AuraV2UploadStageProps {
  stage: AuraV2Stage;
  selectedDocument: AuraV2SelectedDocument | null;
  lastNotice: string | null;
  isLiveActive?: boolean;
  isAuraSpeaking?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  onFileChosen: (file: File) => void;
  onClearFile: () => void;
  onPrepareAnalysis: () => void;
  onBackToWelcome: () => void;
}

export function AuraV2UploadStage({
  stage,
  selectedDocument,
  lastNotice,
  isLiveActive = false,
  isAuraSpeaking = false,
  liveSubtitle,
  onFileChosen,
  onClearFile,
  onPrepareAnalysis,
  onBackToWelcome,
}: AuraV2UploadStageProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const openPicker = () => {
    inputRef.current?.click();
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onFileChosen(file);
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) onFileChosen(file);
  };

  const hasDoc =
    selectedDocument !== null &&
    (stage === "DOCUMENT_SELECTED" || stage === "DOCUMENT_READY_FOR_ANALYSIS");

  return (
    <section
      aria-label="Carga de documento F-DC-125"
      className="mt-4 flex w-full max-w-xl flex-col items-center gap-3 text-center transition-all duration-300"
    >
      {isLiveActive ? (
        <AuraV2LiveSubtitleBox
          text={liveSubtitle?.auraText ?? null}
          isSpeaking={isAuraSpeaking}
          interrupted={liveSubtitle?.auraInterrupted}
          fallbackPlaceholder="Sube tu informe final F-DC-125 en formato PDF o DOCX."
          compact
        />
      ) : (
        <p className="rounded-2xl border border-slate-800/90 bg-slate-900/60 px-5 py-3 text-sm leading-relaxed text-slate-200 backdrop-blur-md">
          {AURA_V2_STATIC_SCRIPTS.REQUEST_FDC_125}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED_FDC_EXTENSIONS.join(",")}
        onChange={handleInputChange}
        className="sr-only"
        aria-label="Seleccionar archivo F-DC-125 en formato PDF o DOCX"
      />

      {!hasDoc ? (
        <div
          role="button"
          tabIndex={0}
          onClick={openPicker}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openPicker();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
            isDragging
              ? "border-cyan-400 bg-cyan-500/10"
              : stage === "DOCUMENT_ERROR"
                ? "border-rose-400/70 bg-rose-950/20 hover:border-rose-300"
                : "border-slate-700 bg-slate-900/45 hover:border-cyan-500/60 hover:bg-slate-900/70"
          }`}
        >
          <UploadCloud
            className={`h-7 w-7 ${
              stage === "DOCUMENT_ERROR" ? "text-rose-300" : "text-cyan-300"
            }`}
            aria-hidden="true"
          />
          <p className="mt-2 text-sm font-medium text-slate-100">
            Arrastra tu F-DC-125 aquí o haz clic para seleccionarlo
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Formatos permitidos: PDF o DOCX · Máximo {MAX_FDC_FILE_SIZE_MB} MB
          </p>
        </div>
      ) : (
        <div className="w-full rounded-2xl border border-cyan-500/35 bg-slate-900/70 p-4 text-left backdrop-blur-md">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-100" title={selectedDocument.name}>
                {selectedDocument.name}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                {selectedDocument.extension.toUpperCase()} · {formatFileSize(selectedDocument.sizeBytes)}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openPicker}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reemplazar</span>
              </button>
              <button
                type="button"
                onClick={onClearFile}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:border-rose-400/60 hover:text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quitar</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onPrepareAnalysis}
              disabled={stage === "DOCUMENT_READY_FOR_ANALYSIS"}
              className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 disabled:cursor-default disabled:bg-cyan-500/40 disabled:text-slate-900"
            >
              {stage === "DOCUMENT_READY_FOR_ANALYSIS" ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Preparado (Fase 4.2)</span>
                </>
              ) : (
                <span>Iniciar análisis</span>
              )}
            </button>
          </div>
        </div>
      )}

      {lastNotice && (
        <div
          aria-live="polite"
          className={`flex w-full items-start gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs ${
            stage === "DOCUMENT_ERROR"
              ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
              : "border-cyan-500/30 bg-cyan-950/25 text-cyan-100"
          }`}
        >
          {stage === "DOCUMENT_ERROR" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
          )}
          <span>{lastNotice}</span>
        </div>
      )}

      <button
        type="button"
        onClick={onBackToWelcome}
        className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Volver a la bienvenida</span>
      </button>
    </section>
  );
}

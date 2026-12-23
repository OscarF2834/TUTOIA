import { AlertTriangle, BookOpen, CheckCircle2, FlaskConical, Loader2, RefreshCw, RotateCcw, Send, Upload, Volume2, X } from "lucide-react";
import type { AuraV2DefenseSession, AuraV2Stage } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import { AuraV2CapturePanel } from "@/presentation/components/features/v2/AuraV2CapturePanel";
import { AuraV2DefenseCompletedCard } from "@/presentation/components/features/v2/AuraV2DefenseCompletedCard";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";
import type { AuraV2LiveDefenseView } from "@/presentation/hooks/useAuraV2Experience";
import type { DefenseAudioIssue } from "@/presentation/hooks/useAuraV2DefenseSession";
import type { AuraV2DefenseResultsState } from "@/presentation/hooks/useAuraV2DefenseResults";
import type { AuraV2Transcription } from "@/presentation/hooks/useAuraV2Transcription";
import type { AuraV2TurnEvaluation } from "@/presentation/hooks/useAuraV2TurnEvaluation";
import type { OralCapturedClip } from "@/presentation/hooks/useAuraV2OralCapture";

export interface AuraV2DefenseStageProps {
  stage: AuraV2Stage;
  session: AuraV2DefenseSession | null;
  defenseResults: AuraV2DefenseResultsState;
  documentResult: FdcDocumentResult | null;
  isSpeaking: boolean;
  audioIssue: DefenseAudioIssue;
  lastNotice: string | null;
  captureState: {
    hasConsent: boolean;
    autoStopOnSilence: boolean;
    elapsedSeconds: number;
    hasSpoken: boolean;
    silenceCountdownMs: number | null;
    capturedClip: OralCapturedClip | null;
    transcription: AuraV2Transcription;
    turn: AuraV2TurnEvaluation;
    captureError: string | null;
  };
  onCancelPreparing: () => void;
  onRetryStart: () => void;
  onReplayQuestion: () => void;
  onContinueReading: () => void;
  onStartCapture: () => void;
  onFinishCapture: () => void;
  onCancelCapture: () => void;
  onRepeatCapture: () => void;
  onDiscardCapture: () => void;
  onToggleAutoSilence: () => void;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
  isLiveActive?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  liveDefense?: AuraV2LiveDefenseView;
  canOpenLiveLab?: boolean;
  onOpenLiveLab?: (sessionId: string) => void;
}

export function AuraV2DefenseStage({
  stage,
  session,
  defenseResults,
  documentResult,
  isSpeaking,
  audioIssue,
  lastNotice,
  captureState,
  onCancelPreparing,
  onRetryStart,
  onReplayQuestion,
  onContinueReading,
  onStartCapture,
  onFinishCapture,
  onCancelCapture,
  onRepeatCapture,
  onDiscardCapture,
  onToggleAutoSilence,
  onNewDocument,
  onBackToWelcome,
  isLiveActive = false,
  liveSubtitle,
  liveDefense,
  canOpenLiveLab = false,
  onOpenLiveLab,
}: AuraV2DefenseStageProps) {
  const projectTitle = documentResult?.project.title?.trim() ?? "Tu proyecto F-DC-125";

  if (stage === "PREPARING_DEFENSE") {
    return (
      <section
        aria-label="Preparando sustentación oral"
        className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center"
      >
        <div className="w-full rounded-2xl border border-cyan-400/25 bg-slate-900/60 px-6 py-5 backdrop-blur-md">
          <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-cyan-300/90">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Preparando sustentación</span>
          </div>
          <h2 className="mt-2 text-base font-medium text-slate-100 md:text-lg">{projectTitle}</h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-300/90 md:text-sm">
            AURA está formulando las preguntas principales de tu sustentación oral.
          </p>
        </div>

        <button
          type="button"
          onClick={onCancelPreparing}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-rose-400/60 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cancelar inicio</span>
        </button>
      </section>
    );
  }

  if (stage === "DEFENSE_COMPLETED") {
    return (
      <AuraV2DefenseCompletedCard
        projectTitle={projectTitle}
        resultsState={defenseResults}
        isLiveActive={isLiveActive}
        isAuraSpeaking={isSpeaking}
        liveSubtitle={liveSubtitle}
        onNewDocument={onNewDocument}
        onBackToWelcome={onBackToWelcome}
      />
    );
  }

  if (stage === "DEFENSE_ERROR" || !session?.activeQuestion) {
    return (
      <section
        aria-label="Error al iniciar la sustentación"
        className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center"
      >
        <div className="w-full rounded-2xl border border-amber-400/35 bg-amber-950/25 px-6 py-5 backdrop-blur-md">
          <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-amber-300">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>No fue posible iniciar la sustentación</span>
          </div>
          <p className="mt-2 text-sm text-amber-100/95">
            {lastNotice ?? "Ocurrió un inconveniente al preparar tu sesión. Puedes reintentar sin perder tu análisis."}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onRetryStart}
            className="inline-flex items-center gap-2 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-5 py-2.5 text-sm font-medium text-cyan-50 transition hover:bg-cyan-400/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Reintentar inicio</span>
          </button>
          <button
            type="button"
            onClick={onNewDocument}
            className="inline-flex items-center gap-2 rounded-full border border-slate-600/50 bg-slate-900/60 px-4 py-2 text-xs text-slate-200 transition hover:border-slate-400"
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

  const question = session.activeQuestion;
  const isEvaluatingTurn = stage === "DEFENSE_EVALUATING_TURN" || Boolean(liveDefense?.isEvaluating);
  const showLiveDefensePanel = isLiveActive || Boolean(liveDefense?.hasPendingAnswer) || Boolean(liveDefense?.isEvaluating);
  const isCapturePhase =
    stage === "DEFENSE_READY_TO_LISTEN" ||
    stage === "DEFENSE_REQUESTING_PERMISSION" ||
    stage === "DEFENSE_LISTENING" ||
    stage === "DEFENSE_PROCESSING_AUDIO" ||
    stage === "DEFENSE_ANSWER_CAPTURED" ||
    isEvaluatingTurn;
  const statusToneClasses: Record<string, string> = {
    listening: "border-emerald-400/40 bg-emerald-500/15 text-emerald-100",
    processing: "border-cyan-400/40 bg-cyan-500/15 text-cyan-100",
    registered: "border-emerald-400/50 bg-emerald-500/20 text-emerald-100",
    confirming: "border-amber-400/40 bg-amber-500/15 text-amber-100",
    followup: "border-amber-400/40 bg-amber-500/15 text-amber-100",
    completed: "border-emerald-400/50 bg-emerald-500/20 text-emerald-100",
    error: "border-rose-400/40 bg-rose-500/15 text-rose-100",
  };

  return (
    <section
      aria-label={`Pregunta ${question.index + 1} de ${session.totalQuestions}`}
      className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center"
    >
      <div className="w-full rounded-2xl border border-cyan-400/25 bg-slate-900/60 px-6 py-5 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <span className="inline-flex items-center rounded-full border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 font-medium text-cyan-100">
            Pregunta {question.index + 1} de {session.totalQuestions}
          </span>
          {question.isFollowUp && (
            <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 font-medium text-amber-100">
              Contrapregunta
            </span>
          )}
          {question.sourceSection && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/60 px-3 py-1 text-slate-300">
              <BookOpen className="h-3 w-3 text-cyan-300" aria-hidden="true" />
              <span>{question.sourceSection}</span>
            </span>
          )}
        </div>

        <div className="mt-3 rounded-xl border border-slate-700/60 bg-slate-950/45 px-4 py-3 text-left">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-cyan-300/80">
            Pregunta académica oficial
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-100 md:text-base">
            {question.questionText}
          </p>
        </div>

        {showLiveDefensePanel && (
          <div className="mt-3 space-y-2.5">
            <AuraV2LiveSubtitleBox
              text={liveSubtitle?.auraText ?? null}
              isSpeaking={isSpeaking}
              interrupted={liveSubtitle?.auraInterrupted}
              speakerLabel="Lo que dice AURA en vivo"
              fallbackPlaceholder={
                isLiveActive
                  ? "AURA está formulando o acompañando esta pregunta en vivo…"
                  : "Voz en vivo pausada. Puedes reanudar o finalizar tu respuesta pendiente."
              }
              compact
            />

            {liveDefense && (
              <div className="rounded-xl border border-slate-700/60 bg-slate-950/55 px-4 py-3 text-left text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    role="status"
                    aria-live="polite"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      statusToneClasses[liveDefense.statusTone] ?? statusToneClasses.listening
                    }`}
                  >
                    {liveDefense.isEvaluating && (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    )}
                    <span>{liveDefense.statusLabel}</span>
                  </span>
                  {liveDefense.wordCount > 0 && (
                    <span className="text-[11px] text-slate-400">
                      {liveDefense.wordCount} palabras acumuladas
                    </span>
                  )}
                </div>

                {liveDefense.accumulatedAnswer ? (
                  <p className="mt-2 leading-relaxed text-slate-200">
                    “{liveDefense.accumulatedAnswer}”
                  </p>
                ) : liveSubtitle?.userText ? (
                  <p className="mt-2 italic leading-relaxed text-cyan-200/85">
                    “{liveSubtitle.userText}”
                  </p>
                ) : (
                  <p className="mt-2 text-slate-400">
                    Habla con naturalidad. Puedes hacer pausas, pedir aclaraciones o que AURA repita la pregunta.
                  </p>
                )}

                {liveDefense.notice && (
                  <p
                    role="status"
                    className={`mt-2 rounded-lg border px-3 py-1.5 text-[11px] ${
                      liveDefense.phase === "ERROR" || liveDefense.phase === "REJECTED"
                        ? "border-amber-400/35 bg-amber-950/30 text-amber-100"
                        : "border-cyan-400/25 bg-cyan-950/30 text-cyan-100"
                    }`}
                  >
                    {liveDefense.notice}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                  {(liveDefense.phase === "ERROR" || liveDefense.phase === "REJECTED") && (
                    <button
                      type="button"
                      disabled={liveDefense.isEvaluating}
                      onClick={liveDefense.clearDraft}
                      className="rounded-full border border-slate-600/60 bg-slate-900/60 px-3 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-rose-400/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Descartar borrador
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!liveDefense.canFinalize || liveDefense.isEvaluating}
                    onClick={liveDefense.finalizeAnswer}
                    className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/55 bg-cyan-500/20 px-4 py-1.5 text-xs font-medium text-cyan-50 transition hover:bg-cyan-400/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {liveDefense.isEvaluating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Procesando respuesta…</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {liveDefense.phase === "ERROR"
                            ? "Reintentar evaluación"
                            : "Finalizar respuesta"}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {!showLiveDefensePanel && captureState.turn.notice && (
          <p role="status" className="mt-3 rounded-lg border border-cyan-400/25 bg-cyan-950/30 px-3 py-1.5 text-xs text-cyan-100">
            {captureState.turn.notice}
          </p>
        )}

        {!showLiveDefensePanel && (
          <div className="mt-4 flex flex-col items-center gap-3">
            {isCapturePhase ? (
              <AuraV2CapturePanel
                stage={stage}
                isAuraSpeaking={isSpeaking}
                hasConsent={captureState.hasConsent}
                autoStopOnSilence={captureState.autoStopOnSilence}
                elapsedSeconds={captureState.elapsedSeconds}
                hasSpoken={captureState.hasSpoken}
                silenceCountdownMs={captureState.silenceCountdownMs}
                capturedClip={captureState.capturedClip}
                transcription={captureState.transcription}
                turn={captureState.turn}
                captureError={captureState.captureError}
                onStartCapture={onStartCapture}
                onFinishCapture={onFinishCapture}
                onCancelCapture={onCancelCapture}
                onRepeatCapture={onRepeatCapture}
                onDiscardCapture={onDiscardCapture}
                onToggleAutoSilence={onToggleAutoSilence}
              />
            ) : audioIssue ? (
              <div className="w-full rounded-xl border border-amber-400/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-100/95">
                <p>{lastNotice ?? "El audio de la pregunta no pudo reproducirse automáticamente."}</p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={isSpeaking}
                    onClick={onReplayQuestion}
                    className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-4 py-1.5 font-medium text-cyan-50 transition hover:bg-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Escuchar pregunta</span>
                  </button>
                  <button
                    type="button"
                    onClick={onContinueReading}
                    className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-4 py-1.5 font-medium text-emerald-100 transition hover:bg-emerald-500/25"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Continuar leyendo</span>
                  </button>
                </div>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3.5 py-1 text-xs text-cyan-200">
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AURA está formulando la pregunta…</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          disabled={
            isSpeaking ||
            isEvaluatingTurn ||
            captureState.turn.isBusy ||
            stage === "DEFENSE_REQUESTING_PERMISSION" ||
            stage === "DEFENSE_LISTENING" ||
            stage === "DEFENSE_PROCESSING_AUDIO"
          }
          onClick={onReplayQuestion}
          className="inline-flex items-center gap-2 rounded-full border border-slate-600/60 bg-slate-900/60 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Repetir pregunta</span>
        </button>
        <button
          type="button"
          onClick={onNewDocument}
          className="text-xs text-slate-400 transition hover:text-slate-200"
        >
          Cargar otro documento
        </button>
        <button
          type="button"
          onClick={onBackToWelcome}
          className="text-xs text-slate-400 transition hover:text-slate-200"
        >
          Volver a la bienvenida
        </button>
      </div>

      {canOpenLiveLab && onOpenLiveLab && !isEvaluatingTurn && !captureState.turn.isBusy ? (
        <button
          type="button"
          onClick={() => onOpenLiveLab(session.sessionId)}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-950/25 px-3.5 py-1.5 text-[11px] font-medium text-amber-200 transition hover:border-amber-400/60 hover:bg-amber-900/35"
        >
          <FlaskConical className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
          <span>Probar esta sesión en AURA Live (experimental)</span>
        </button>
      ) : null}
    </section>
  );
}

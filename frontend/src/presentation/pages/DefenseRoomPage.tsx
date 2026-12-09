import { useState } from "react";
import { AlertCircle, ArrowLeft, Bot, GraduationCap, Info, Play, Volume2 } from "lucide-react";
import type { DefenseState, JuryProfile } from "@/domain/models/defense";
import {
  DEFENSE_STATE_LABELS,
  JURY_PROFILE_LABELS,
  JURY_PROFILE_OPTIONS,
  resolveVoiceStatusMeta,
} from "@/domain/rules/defenseRules";
import { FDC_TYPE_LABELS, getGapAxisLabel } from "@/domain/rules/fdcFileRules";
import { AuraLiveOrb } from "@/presentation/components/features/defense/AuraLiveOrb";
import { DefenseControlsBar } from "@/presentation/components/features/defense/DefenseControlsBar";
import { DefenseFinalSummaryCard } from "@/presentation/components/features/defense/DefenseFinalSummaryCard";
import { DefenseTranscriptPanel } from "@/presentation/components/features/defense/DefenseTranscriptPanel";
import { Badge, Button, Card, Select } from "@/presentation/components/ui";
import {
  useDefenseSession,
  type InitialDefenseParams,
} from "@/presentation/hooks/useDefenseSession";

export interface DefenseRoomPageProps {
  initialParams?: InitialDefenseParams;
  onBackToFdc: () => void;
  onOpenHumanValidation?: (sessionId: string) => void;
}

export default function DefenseRoomPage({
  initialParams,
  onBackToFdc,
  onOpenHumanValidation,
}: DefenseRoomPageProps) {
  const {
    session,
    fdcDocument,
    isHydrating,
    isCreating,
    isSubmittingTurn,
    hasPendingAudioRetry,
    fallbackNotice,
    exportingFormat,
    exportError,
    isLoadingSpeech,
    isAuraSpeaking,
    needsPlayGesture,
    isRecording,
    autoSubmitOnSilence,
    voiceInfo,
    audioLevel,
    frequencyBins,
    elapsedSeconds,
    hasSpoken,
    silenceCountdownMs,
    errorMessage,
    startSession,
    exportActa,
    repeatQuestion,
    startMic,
    retryPendingAudioTurn,
    stopAndSubmitMic,
    restartMic,
    toggleAutoSubmit,
    submitTextTurn,
    resetDefenseSession,
  } = useDefenseSession(initialParams);

  const [selectedJury, setSelectedJury] = useState<JuryProfile>("ESTANDAR_UTS");

  const visualState: DefenseState = isSubmittingTurn
    ? "EVALUATING_TURN"
    : isLoadingSpeech
      ? "PREPARING"
      : isAuraSpeaking
        ? "AURA_SPEAKING"
        : isRecording
          ? "LISTENING_STUDENT"
          : (session?.state ?? "PREPARING");

  const currentQuestion = session?.plannedQuestions[session.currentQuestionIndex];
  const fdcType = fdcDocument?.fdcType ?? "FDC_125";
  const currentAxisLabel = currentQuestion
    ? getGapAxisLabel(currentQuestion.thematicAxis, fdcType)
    : "Sustentación oral";
  const voiceMeta = resolveVoiceStatusMeta(voiceInfo);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-5">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
              <GraduationCap className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl">
                  Sala de Sustentación Oral · AURA
                </h1>
                <Badge variant="brand" size="sm">
                  UTS · Módulo 2
                </Badge>
                {session && (
                  <Badge variant="info" size="sm">
                    {JURY_PROFILE_LABELS[session.juryProfile]}
                  </Badge>
                )}
                {session && voiceMeta && (
                  <Badge variant={voiceMeta.badgeVariant} size="sm" dot>
                    {voiceMeta.badgeLabel}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-600 sm:text-sm">
                {fdcDocument
                  ? `${fdcDocument.project.title} (${FDC_TYPE_LABELS[fdcDocument.fdcType]})`
                  : "Simulación evaluativa con Gemini Dialog, Gemini TTS y Gemini Transcribe."}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onBackToFdc}
            leftIcon={<ArrowLeft className="h-4 w-4" />}
          >
            Volver al Módulo 1
          </Button>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {fallbackNotice && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950 sm:text-sm"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{fallbackNotice}</span>
          </div>
        )}

        {voiceMeta?.notice && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs font-medium text-amber-950"
          >
            <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{voiceMeta.notice}</span>
          </div>
        )}

        {(isHydrating || isCreating) && (
          <Card title="Preparando sala con AURA">
            <p className="text-sm text-slate-600">
              {isCreating
                ? "Generando preguntas contextualizadas al documento FDC y configurando voz de AURA…"
                : "Recuperando el estado de tu última sustentación guardada en esta sesión…"}
            </p>
          </Card>
        )}

        {!isHydrating && !isCreating && !session && (
          <Card
            title="No hay una sustentación activa en curso"
            subtitle="Inicia una nueva sesión desde el último documento FDC analizado o regresa al Módulo 1 para cargar uno."
          >
            {fdcDocument ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                  <p className="font-semibold text-slate-900">{fdcDocument.project.title}</p>
                  <p className="mt-1 text-xs text-slate-600">
                    {FDC_TYPE_LABELS[fdcDocument.fdcType]} · {fdcDocument.originalFilename}
                  </p>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="sm:w-72">
                    <Select
                      label="Perfil de jurado evaluador"
                      value={selectedJury}
                      options={JURY_PROFILE_OPTIONS}
                      onChange={(e) => setSelectedJury(e.target.value as JuryProfile)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    onClick={() => void startSession(fdcDocument.documentId, selectedJury)}
                    leftIcon={<Play className="h-4 w-4" />}
                  >
                    Iniciar sustentación con AURA
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-slate-600">
                  Primero analiza una propuesta F-DC-124 o informe F-DC-125 en el Módulo 1.
                </p>
                <Button type="button" variant="primary" size="md" onClick={onBackToFdc}>
                  Ir al Módulo 1 · Análisis FDC
                </Button>
              </div>
            )}
          </Card>
        )}

        {!isHydrating && !isCreating && session && (
          <div className="space-y-6">
            <section className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
              <div className="flex flex-col justify-between gap-4 lg:col-span-7">
                {session.state === "COMPLETED" ? (
                  <DefenseFinalSummaryCard
                    session={session}
                    isLoadingSpeech={isLoadingSpeech}
                    isAuraSpeaking={isAuraSpeaking}
                    exportingFormat={exportingFormat}
                    exportError={exportError}
                    onExportActa={(format) => void exportActa(format)}
                    onReplayClosing={repeatQuestion}
                    onStartNewDefense={resetDefenseSession}
                    onOpenHumanValidation={onOpenHumanValidation}
                  />
                ) : (
                  <>
                    <Card
                      title={`Pregunta activa · ${currentAxisLabel}`}
                      subtitle={
                        currentQuestion?.sourceSection
                          ? `Referencia documental: ${currentQuestion.sourceSection}`
                          : undefined
                      }
                      headerAction={
                        session.isFollowUpPending ? (
                          <Badge variant="warning" size="sm">
                            Contrapregunta
                          </Badge>
                        ) : (
                          <Badge variant="info" size="sm">
                            AURA
                          </Badge>
                        )
                      }
                    >
                      <div className="flex items-start gap-3 text-base font-medium leading-relaxed text-slate-900 sm:text-lg">
                        <Bot className="mt-1 h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
                        <p>{session.activeQuestionText}</p>
                      </div>
                    </Card>

                    <DefenseControlsBar
                      state={visualState}
                      currentQuestionIndex={session.currentQuestionIndex}
                      totalQuestions={session.totalQuestions}
                      isFollowUpPending={session.isFollowUpPending}
                      isRecording={isRecording}
                      isSubmitting={isSubmittingTurn}
                      isLoadingSpeech={isLoadingSpeech}
                      isAuraSpeaking={isAuraSpeaking}
                      needsPlayGesture={needsPlayGesture}
                      hasPendingAudioRetry={hasPendingAudioRetry}
                      elapsedSeconds={elapsedSeconds}
                      hasSpoken={hasSpoken}
                      silenceCountdownMs={silenceCountdownMs}
                      autoSubmitOnSilence={autoSubmitOnSilence}
                      onStartMic={startMic}
                      onRetryPendingAudio={retryPendingAudioTurn}
                      onStopAndSubmitMic={stopAndSubmitMic}
                      onRestartMic={restartMic}
                      onToggleAutoSubmit={toggleAutoSubmit}
                      onRepeatQuestion={repeatQuestion}
                      onSubmitText={submitTextTurn}
                    />
                  </>
                )}
              </div>

              <div className="lg:col-span-5">
                <AuraLiveOrb
                  state={visualState}
                  audioLevel={audioLevel}
                  frequencyBins={frequencyBins}
                  statusLabel={
                    isLoadingSpeech
                      ? "Preparando voz de AURA…"
                      : DEFENSE_STATE_LABELS[visualState]
                  }
                  subLabel={
                    session.state === "COMPLETED"
                      ? "Evaluación consolidada lista"
                      : `Eje actual: ${currentAxisLabel}`
                  }
                />
              </div>
            </section>

            <section className="w-full">
              <DefenseTranscriptPanel
                turns={session.turns}
                state={visualState}
                fdcType={fdcType}
              />
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

import { AuraV2AnalysisSummary } from "@/presentation/components/features/v2/AuraV2AnalysisSummary";
import { AuraV2ControlDock } from "@/presentation/components/features/v2/AuraV2ControlDock";
import { AuraV2DefenseStage } from "@/presentation/components/features/v2/AuraV2DefenseStage";
import { AuraV2ReadyStage } from "@/presentation/components/features/v2/AuraV2ReadyStage";
import { AuraV2Shell } from "@/presentation/components/features/v2/AuraV2Shell";
import { AuraV2Sphere } from "@/presentation/components/features/v2/AuraV2Sphere";
import { AuraV2UploadStage } from "@/presentation/components/features/v2/AuraV2UploadStage";
import { AuraV2WelcomeStage } from "@/presentation/components/features/v2/AuraV2WelcomeStage";
import { useAuraV2Experience } from "@/presentation/hooks/useAuraV2Experience";

export interface AuraV2PageProps {
  onBackToV1: () => void;
  onOpenLiveLab?: (sessionId: string) => void;
}

export default function AuraV2Page({ onBackToV1, onOpenLiveLab }: AuraV2PageProps) {
  const experience = useAuraV2Experience();
  const isPreparingVoice = experience.stage === "WELCOME_PREPARING_SPEECH";
  const isAnalyzing = experience.stage === "ANALYZING_DOCUMENT";
  const isSummary = experience.stage === "DOCUMENT_SUMMARY";
  const isAwaitingConfirm = experience.stage === "AWAITING_READY_CONFIRM";
  const isDefenseStage =
    experience.stage === "PREPARING_DEFENSE" ||
    experience.stage === "DEFENSE_ACTIVE" ||
    experience.stage === "DEFENSE_READY_TO_LISTEN" ||
    experience.stage === "DEFENSE_REQUESTING_PERMISSION" ||
    experience.stage === "DEFENSE_LISTENING" ||
    experience.stage === "DEFENSE_PROCESSING_AUDIO" ||
    experience.stage === "DEFENSE_ANSWER_CAPTURED" ||
    experience.stage === "DEFENSE_EVALUATING_TURN" ||
    experience.stage === "DEFENSE_COMPLETED" ||
    experience.stage === "DEFENSE_ERROR";
  const isCaptureBusy =
    experience.stage === "DEFENSE_REQUESTING_PERMISSION" ||
    experience.stage === "DEFENSE_LISTENING" ||
    experience.stage === "DEFENSE_PROCESSING_AUDIO" ||
    experience.stage === "DEFENSE_EVALUATING_TURN";
  const stageLabel =
    experience.stage === "DEFENSE_COMPLETED"
      ? "Etapa 6 · Resultados finales"
      : isDefenseStage
        ? "Etapa 5 · Sustentación oral"
    : isAwaitingConfirm
      ? "Etapa 4 · Confirmación"
      : isSummary
        ? "Etapa 3 · Resumen del proyecto"
        : isAnalyzing
          ? "Etapa 3 · Revisando documento"
          : experience.isDocumentStage
            ? "Etapa 2 · Carga F-DC-125"
            : "Etapa 1 · Bienvenida";
  const isSpeakingNow =
    experience.stage === "WELCOME_SPEAKING" ||
    experience.isSpeakingDocumentPrompt ||
    experience.isSummarySpeaking ||
    (experience.liveMode.active && experience.liveMode.isAuraSpeaking);
  const sphereVisualState =
    isAnalyzing || experience.stage === "PREPARING_DEFENSE" || experience.stage === "DEFENSE_EVALUATING_TURN"
      ? "analizando"
      : experience.liveMode.active
        ? experience.liveMode.isAuraSpeaking
          ? "hablando"
          : "escuchando"
        : experience.visualState;

  return (
    <AuraV2Shell onBackToV1={onBackToV1} stageLabel={stageLabel}>
      <div className="flex w-full max-w-4xl flex-col items-center">
        <AuraV2Sphere
          visualState={sphereVisualState}
          telemetryRef={experience.telemetryRef}
          statusLabelOverride={
            isPreparingVoice
              ? "Preparando voz"
              : isAnalyzing
                ? "Analizando documento"
                : experience.stage === "PREPARING_DEFENSE" && !experience.isSummarySpeaking
                  ? "Preparando sustentación"
                  : experience.stage === "DEFENSE_EVALUATING_TURN" || experience.liveDefense.isEvaluating
                    ? "Procesando respuesta"
                    : experience.stage === "DEFENSE_COMPLETED"
                      ? "Sustentación finalizada"
                      : isDefenseStage && experience.liveMode.active
                        ? experience.liveDefense.statusLabel
                        : undefined
          }
          statusSubtitleOverride={
            isPreparingVoice
              ? "Conectando con la voz de AURA"
              : isAnalyzing
                ? "Espera un momento, te avisaré al terminar"
                : experience.stage === "DEFENSE_READY_TO_LISTEN"
                  ? experience.liveMode.active
                    ? "Habla con naturalidad o pulsa «Finalizar respuesta»"
                    : "Preparado para escuchar tu respuesta"
                  : experience.stage === "DEFENSE_PROCESSING_AUDIO"
                    ? "Procesando tu respuesta grabada"
                    : experience.stage === "DEFENSE_EVALUATING_TURN" || experience.liveDefense.isEvaluating
                      ? "Revisando tu respuesta para continuar"
                      : experience.stage === "DEFENSE_COMPLETED"
                        ? experience.defenseResults.status === "loading"
                          ? "Cargando resultados finales"
                          : experience.defenseResults.isSpeakingClosing
                            ? "Presentando resultados finales"
                            : "Has completado tu sustentación oral"
                        : undefined
          }
        />

        {isDefenseStage ? (
          <AuraV2DefenseStage
            stage={experience.stage}
            session={experience.defenseSession}
            defenseResults={experience.defenseResults}
            documentResult={experience.analysisResult}
            isSpeaking={experience.isSummarySpeaking || experience.isDefenseVoiceBusy || experience.defenseResults.isSpeakingClosing}
            audioIssue={experience.defenseAudioIssue}
            lastNotice={experience.lastNotice}
            captureState={experience.oralCapture}
            onCancelPreparing={experience.handleCancelDefense}
            onRetryStart={experience.handleRetryDefense}
            onReplayQuestion={experience.handleReplayDefenseQuestion}
            onContinueReading={experience.handleContinueReadingDefense}
            onStartCapture={() => void experience.oralCapture.startCapture()}
            onFinishCapture={experience.oralCapture.finishCapture}
            onCancelCapture={experience.oralCapture.cancelCapture}
            onRepeatCapture={() => void experience.oralCapture.repeatCapture()}
            onDiscardCapture={experience.oralCapture.discardCaptured}
            onToggleAutoSilence={experience.oralCapture.toggleAutoStopOnSilence}
            onNewDocument={experience.handleClearFile}
            onBackToWelcome={experience.handleBackToWelcome}
            isLiveActive={experience.liveMode.active}
            liveSubtitle={experience.liveMode.subtitles}
            liveDefense={experience.liveDefense}
            canOpenLiveLab={experience.liveLabEnabled && !experience.liveMode.active && Boolean(onOpenLiveLab)}
            onOpenLiveLab={onOpenLiveLab}
          />
        ) : isAwaitingConfirm ? (
          <AuraV2ReadyStage
            stage={experience.stage}
            result={experience.analysisResult}
            speechParams={experience.readySpeechParams}
            micStatus={experience.confirmMicStatus}
            micSupported={experience.confirmMicSupported}
            interimTranscript={experience.confirmInterimTranscript}
            isSpeakingPrompt={experience.isConfirmVoiceActive}
            isLiveActive={experience.liveMode.active}
            isAuraSpeaking={experience.liveMode.isAuraSpeaking}
            liveSubtitle={experience.liveMode.subtitles}
            lastNotice={experience.lastNotice ?? experience.liveMode.notice}
            onConfirmReady={experience.handleConfirmReady}
            onNeedMoreTime={experience.handleNeedMoreTime}
            onStartMic={experience.handleStartConfirmMic}
            onStopMic={experience.handleStopConfirmMic}
            onNewDocument={experience.handleClearFile}
            onBackToWelcome={experience.handleBackToWelcome}
          />
        ) : isAnalyzing || isSummary ? (
          <AuraV2AnalysisSummary
            mode={isAnalyzing ? "analyzing" : "summary"}
            progress={experience.progress}
            result={experience.analysisResult}
            metadataStatus={experience.metadataStatus}
            canRetryMetadata={Boolean(experience.completedDocId)}
            isLiveActive={experience.liveMode.active}
            isAuraSpeaking={experience.liveMode.isAuraSpeaking}
            liveSubtitle={experience.liveMode.subtitles}
            onCancelAnalysis={experience.handleCancelAnalysis}
            onRetryMetadata={experience.handleRetryMetadata}
            onNewDocument={experience.handleClearFile}
            onBackToWelcome={experience.handleBackToWelcome}
          />
        ) : experience.isDocumentStage ? (
          <AuraV2UploadStage
            stage={experience.stage}
            selectedDocument={experience.selectedDocument}
            lastNotice={experience.lastNotice}
            isLiveActive={experience.liveMode.active}
            isAuraSpeaking={experience.liveMode.isAuraSpeaking}
            liveSubtitle={experience.liveMode.subtitles}
            onFileChosen={experience.handleFileChosen}
            onClearFile={experience.handleClearFile}
            onPrepareAnalysis={experience.handleStartAnalysis}
            onBackToWelcome={experience.handleBackToWelcome}
          />
        ) : (
          <AuraV2WelcomeStage
            stage={experience.stage}
            canContinue={experience.canContinue}
            lastNotice={experience.lastNotice}
            isNativeLiveAvailable={experience.liveMode.available}
            isLiveActive={experience.liveMode.active}
            isLiveConnecting={experience.liveMode.connecting}
            isAuraSpeaking={experience.liveMode.isAuraSpeaking}
            liveSubtitle={experience.liveMode.subtitles}
            onActivateVoice={experience.handleActivateVoice}
            onContinue={experience.handleContinue}
            onBackToWelcome={experience.handleBackToWelcome}
          />
        )}

        {experience.liveMode.notice && !isAwaitingConfirm && (
          <p
            role="status"
            className="mt-3 max-w-xl rounded-xl border border-amber-400/25 bg-amber-950/25 px-3.5 py-2 text-center text-xs text-amber-100/95"
          >
            {experience.liveMode.notice}
          </p>
        )}

        <div className="mt-4">
          <AuraV2ControlDock
            isMuted={experience.isMuted}
            isSpeaking={isSpeakingNow || experience.isDefenseVoiceBusy || experience.defenseResults.isSpeakingClosing}
            isPreparing={
              isPreparingVoice ||
              isAnalyzing ||
              experience.stage === "PREPARING_DEFENSE" ||
              experience.stage === "DEFENSE_ERROR" ||
              experience.isDefenseVoiceBusy ||
              experience.defenseResults.isSpeakingClosing ||
              (experience.stage === "DEFENSE_COMPLETED" && experience.defenseResults.status !== "ready") ||
              isCaptureBusy
            }
            voiceStatus={experience.voiceStatus}
            liveMode={experience.liveMode}
            onToggleMute={experience.handleToggleMute}
            onReplay={experience.handleReplay}
          />
        </div>
      </div>
    </AuraV2Shell>
  );
}

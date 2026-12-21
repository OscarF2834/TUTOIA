import { AuraV2AnalysisSummary } from "@/presentation/components/features/v2/AuraV2AnalysisSummary";
import { AuraV2ControlDock } from "@/presentation/components/features/v2/AuraV2ControlDock";
import { AuraV2ReadyStage } from "@/presentation/components/features/v2/AuraV2ReadyStage";
import { AuraV2Shell } from "@/presentation/components/features/v2/AuraV2Shell";
import { AuraV2Sphere } from "@/presentation/components/features/v2/AuraV2Sphere";
import { AuraV2UploadStage } from "@/presentation/components/features/v2/AuraV2UploadStage";
import { AuraV2WelcomeStage } from "@/presentation/components/features/v2/AuraV2WelcomeStage";
import { useAuraV2Experience } from "@/presentation/hooks/useAuraV2Experience";

export interface AuraV2PageProps {
  onBackToV1: () => void;
}

export default function AuraV2Page({ onBackToV1 }: AuraV2PageProps) {
  const experience = useAuraV2Experience();
  const isPreparingVoice = experience.stage === "WELCOME_PREPARING_SPEECH";
  const isAnalyzing = experience.stage === "ANALYZING_DOCUMENT";
  const isSummary = experience.stage === "DOCUMENT_SUMMARY";
  const isAwaitingConfirm = experience.stage === "AWAITING_READY_CONFIRM";
  const isPreparingDefense = experience.stage === "PREPARING_DEFENSE";
  const stageLabel = isPreparingDefense
    ? "Listo para sustentar"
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
    experience.isSummarySpeaking;

  return (
    <AuraV2Shell onBackToV1={onBackToV1} stageLabel={stageLabel}>
      <div className="flex w-full max-w-4xl flex-col items-center">
        <AuraV2Sphere
          visualState={experience.visualState}
          telemetryRef={experience.telemetryRef}
          statusLabelOverride={
            isPreparingVoice
              ? "Preparando voz"
              : isAnalyzing
                ? experience.progress?.label ?? "Revisando documento"
                : undefined
          }
          statusSubtitleOverride={
            isPreparingVoice
              ? "Conectando con la voz de AURA"
              : isAnalyzing
                ? "Espera un momento, te avisaré al terminar"
                : undefined
          }
        />

        {isAwaitingConfirm || isPreparingDefense ? (
          <AuraV2ReadyStage
            stage={experience.stage}
            result={experience.analysisResult}
            speechParams={experience.readySpeechParams}
            micStatus={experience.confirmMicStatus}
            micSupported={experience.confirmMicSupported}
            interimTranscript={experience.confirmInterimTranscript}
            isSpeakingPrompt={experience.isSummarySpeaking}
            lastNotice={experience.lastNotice}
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
            onActivateVoice={experience.handleActivateVoice}
            onContinue={experience.handleContinue}
            onBackToWelcome={experience.handleBackToWelcome}
          />
        )}

        <div className="mt-4">
          <AuraV2ControlDock
            isMuted={experience.isMuted}
            isSpeaking={isSpeakingNow}
            isPreparing={isPreparingVoice || isAnalyzing || isPreparingDefense}
            voiceStatus={experience.voiceStatus}
            onToggleMute={experience.handleToggleMute}
            onReplay={experience.handleReplay}
          />
        </div>
      </div>
    </AuraV2Shell>
  );
}

import { AuraV2ControlDock } from "@/presentation/components/features/v2/AuraV2ControlDock";
import { AuraV2Shell } from "@/presentation/components/features/v2/AuraV2Shell";
import { AuraV2Sphere } from "@/presentation/components/features/v2/AuraV2Sphere";
import { AuraV2WelcomeStage } from "@/presentation/components/features/v2/AuraV2WelcomeStage";
import { useAuraV2Experience } from "@/presentation/hooks/useAuraV2Experience";

export interface AuraV2PageProps {
  onBackToV1: () => void;
}

export default function AuraV2Page({ onBackToV1 }: AuraV2PageProps) {
  const experience = useAuraV2Experience();
  const stageLabel =
    experience.stage === "AWAITING_DOCUMENT"
      ? "Etapa 2 · En espera de documento"
      : "Etapa 1 · Bienvenida";

  const isPreparingVoice = experience.stage === "WELCOME_PREPARING_SPEECH";

  return (
    <AuraV2Shell onBackToV1={onBackToV1} stageLabel={stageLabel}>
      <div className="flex w-full max-w-4xl flex-col items-center">
        <AuraV2Sphere
          visualState={experience.visualState}
          telemetryRef={experience.telemetryRef}
          statusLabelOverride={isPreparingVoice ? "Preparando voz" : undefined}
          statusSubtitleOverride={
            isPreparingVoice ? "Conectando síntesis neuronal · es-CO" : undefined
          }
        />

        <AuraV2WelcomeStage
          stage={experience.stage}
          canContinue={experience.canContinue}
          lastNotice={experience.lastNotice}
          onActivateVoice={experience.handleActivateVoice}
          onContinue={experience.handleContinue}
          onBackToWelcome={experience.handleBackToWelcome}
        />

        {experience.stage !== "AWAITING_DOCUMENT" && (
          <div className="mt-4">
            <AuraV2ControlDock
              isMuted={experience.isMuted}
              isSpeaking={experience.stage === "WELCOME_SPEAKING"}
              isPreparing={experience.stage === "WELCOME_PREPARING_SPEECH"}
              voiceStatus={experience.voiceStatus}
              onToggleMute={experience.handleToggleMute}
              onReplay={experience.handleReplay}
            />
          </div>
        )}
      </div>
    </AuraV2Shell>
  );
}

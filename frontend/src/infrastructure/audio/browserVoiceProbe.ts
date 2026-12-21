import type { AuraV2BrowserVoiceProbe } from "@/domain/models/auraV2";
import { pickSpanishFemaleVoice } from "@/infrastructure/audio/spanishVoiceSelector";

export function probeBrowserSpanishVoices(): AuraV2BrowserVoiceProbe {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return {
      supported: false,
      selectedVoiceName: null,
      selectedLang: null,
      hasLocalSpanishVoice: false,
      totalSpanishVoices: 0,
    };
  }

  const voices = window.speechSynthesis.getVoices();
  const spanishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("es"));
  const selected = pickSpanishFemaleVoice(voices);
  const hasLocalSpanishVoice = spanishVoices.some((v) => v.localService === true);

  return {
    supported: true,
    selectedVoiceName: selected?.name ?? null,
    selectedLang: selected?.lang ?? null,
    hasLocalSpanishVoice,
    totalSpanishVoices: spanishVoices.length,
  };
}

export function selectPreferredBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return pickSpanishFemaleVoice(voices);
}

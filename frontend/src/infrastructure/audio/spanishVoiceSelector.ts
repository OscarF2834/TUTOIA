const FEMALE_VOICE_HINTS = [
  "salome",
  "salomé",
  "sabina",
  "helena",
  "paulina",
  "monica",
  "mónica",
  "dalia",
  "paloma",
  "elvira",
  "laura",
  "elena",
  "camila",
  "sofia",
  "sofía",
  "valentina",
  "maria",
  "maría",
  "andrea",
  "lucia",
  "lucía",
  "female",
  "mujer",
  "femenin",
] as const;

const MALE_VOICE_HINTS = [
  "gonzalo",
  "jorge",
  "raul",
  "raúl",
  "pablo",
  "alvaro",
  "álvaro",
  "diego",
  "tomas",
  "tomás",
  "carlos",
  "alonso",
  "male",
  "hombre",
  "masculin",
] as const;

const LATAM_SPANISH_PREFIXES = [
  "es-419",
  "es-mx",
  "es-pe",
  "es-cl",
  "es-ar",
  "es-us",
  "es-ec",
  "es-ve",
  "es-uy",
  "es-py",
  "es-bo",
  "es-cr",
  "es-pa",
  "es-do",
] as const;

function hasHint(name: string, hints: readonly string[]): boolean {
  const normalized = name.toLowerCase();
  return hints.some((hint) => normalized.includes(hint));
}

function isLatamSpanish(lang: string): boolean {
  const lower = lang.toLowerCase();
  return LATAM_SPANISH_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function pickSpanishFemaleVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const spanishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("es"));
  if (spanishVoices.length === 0) return null;

  const isFemale = (v: SpeechSynthesisVoice) =>
    hasHint(v.name, FEMALE_VOICE_HINTS) && !hasHint(v.name, MALE_VOICE_HINTS);
  const notMale = (v: SpeechSynthesisVoice) => !hasHint(v.name, MALE_VOICE_HINTS);

  return (
    spanishVoices.find((v) => v.lang.toLowerCase() === "es-co" && isFemale(v)) ??
    spanishVoices.find((v) => isLatamSpanish(v.lang) && isFemale(v)) ??
    spanishVoices.find((v) => isFemale(v)) ??
    spanishVoices.find((v) => v.lang.toLowerCase() === "es-co" && notMale(v)) ??
    spanishVoices.find((v) => notMale(v)) ??
    spanishVoices.find((v) => v.lang.toLowerCase() === "es-co") ??
    spanishVoices.find((v) => v.lang.toLowerCase().startsWith("es-419")) ??
    spanishVoices.find((v) => v.lang.toLowerCase().startsWith("es-es")) ??
    spanishVoices[0] ??
    null
  );
}

export function selectBrowserSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  return pickSpanishFemaleVoice(window.speechSynthesis.getVoices());
}

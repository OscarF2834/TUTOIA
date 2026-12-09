import { useEffect, useRef, useState, type FormEvent } from "react";
import { Mic, MicOff, Send } from "lucide-react";
import { validateTextTurn } from "@/domain/rules/defenseRules";
import { BrowserSpeechDictationAdapter } from "@/infrastructure/audio/BrowserSpeechDictationAdapter";
import { Button, Textarea } from "@/presentation/components/ui";

export interface DefenseTextFallbackFormProps {
  canInteract: boolean;
  isBusy: boolean;
  onSubmitText: (text: string) => Promise<boolean>;
}

export function DefenseTextFallbackForm({
  canInteract,
  isBusy,
  onSubmitText,
}: DefenseTextFallbackFormProps) {
  const [draftText, setDraftText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [textError, setTextError] = useState<string | null>(null);
  const [isDictating, setIsDictating] = useState(false);

  const dictationRef = useRef<BrowserSpeechDictationAdapter | null>(null);
  const supportsDictation = BrowserSpeechDictationAdapter.isSupported();

  useEffect(() => {
    return () => {
      dictationRef.current?.stop();
    };
  }, []);

  const toggleDictation = () => {
    if (isDictating) {
      dictationRef.current?.stop();
      setIsDictating(false);
      setInterimText("");
      return;
    }

    if (!dictationRef.current) {
      dictationRef.current = new BrowserSpeechDictationAdapter();
    }
    setTextError(null);
    setIsDictating(true);
    dictationRef.current.start(
      {
        onTranscript: (finalText, interim) => {
          setDraftText(finalText);
          setInterimText(interim);
        },
        onError: (msg) => {
          setTextError(msg);
          setIsDictating(false);
          setInterimText("");
        },
        onEnd: () => {
          setIsDictating(false);
          setInterimText("");
        },
      },
      draftText,
    );
  };

  const handleTextSubmit = async (event: FormEvent) => {
    event.preventDefault();
    dictationRef.current?.stop();
    setIsDictating(false);
    setInterimText("");

    const fullText = [draftText.trim(), interimText.trim()].filter(Boolean).join(" ").trim();
    const validationError = validateTextTurn(fullText);
    if (validationError) {
      setTextError(validationError);
      return;
    }
    setTextError(null);
    const accepted = await onSubmitText(fullText);
    if (accepted) {
      setDraftText("");
    }
  };

  const displayValue = interimText ? `${draftText}${draftText ? " " : ""}${interimText}` : draftText;

  return (
    <form onSubmit={handleTextSubmit} className="space-y-3 border-t border-slate-200 pt-3">
      <Textarea
        label="Respuesta escrita o dictado local de respaldo"
        placeholder="Escribe aquí su sustentación o usa «Dictar por voz (local)» si hay fallas con el audio en la nube…"
        value={displayValue}
        onChange={(e) => {
          setInterimText("");
          setDraftText(e.target.value);
          if (textError) setTextError(null);
        }}
        error={textError ?? undefined}
        disabled={!canInteract}
        rows={3}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {supportsDictation ? (
          <Button
            type="button"
            variant={isDictating ? "danger" : "outline"}
            size="sm"
            disabled={!canInteract || isBusy}
            onClick={toggleDictation}
            leftIcon={isDictating ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          >
            {isDictating ? "Detener dictado" : "Dictar por voz (local)"}
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={!canInteract}
          isLoading={isBusy}
          leftIcon={<Send className="h-3.5 w-3.5" />}
        >
          Enviar respuesta escrita
        </Button>
      </div>
    </form>
  );
}

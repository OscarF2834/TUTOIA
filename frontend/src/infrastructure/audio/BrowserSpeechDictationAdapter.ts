interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    readonly [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

export interface DictationCallbacks {
  onTranscript: (finalText: string, interimText: string) => void;
  onError: (message: string, errorCode?: string) => void;
  onEnd: () => void;
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export class BrowserSpeechDictationAdapter {
  private recognition: BrowserSpeechRecognitionInstance | null = null;
  private committedText = "";

  static isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  start(callbacks: DictationCallbacks, initialText = ""): void {
    this.stop();
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      callbacks.onError("Tu navegador no soporta dictado local por voz.");
      return;
    }

    this.committedText = initialText.trim();
    const instance = new Ctor();
    instance.lang = "es-CO";
    instance.continuous = true;
    instance.interimResults = true;

    instance.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const phrase = result?.[0]?.transcript?.trim() ?? "";
        if (!phrase) continue;
        if (result?.isFinal) {
          this.committedText = this.committedText
            ? `${this.committedText} ${phrase}`
            : phrase;
        } else {
          interim = interim ? `${interim} ${phrase}` : phrase;
        }
      }
      callbacks.onTranscript(this.committedText, interim);
    };

    instance.onerror = (event) => {
      if (event.error !== "aborted") {
        callbacks.onError(
          "No se pudo completar el dictado local; puedes editar o escribir tu respuesta.",
          event.error,
        );
      }
    };

    instance.onend = () => {
      if (this.recognition === instance) {
        this.recognition = null;
        callbacks.onEnd();
      }
    };

    this.recognition = instance;
    instance.start();
  }

  stop(): void {
    if (!this.recognition) return;
    const current = this.recognition;
    this.recognition = null;
    try {
      current.stop();
    } catch {
      current.abort();
    }
  }
}

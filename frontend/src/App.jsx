import { useEffect, useState } from "react";
import Landing from "./components/Landing";
import Sala from "./components/Sala";
import ZonaAvisos from "./components/ZonaAvisos";
import { Button } from "@/presentation/components/ui";
import AuraV2LiveLabPage from "@/presentation/pages/AuraV2LiveLabPage";
import AuraV2Page from "@/presentation/pages/AuraV2Page";
import DefenseRoomPage from "@/presentation/pages/DefenseRoomPage";
import FdcIngestionPage from "@/presentation/pages/FdcIngestionPage";
import HistoryAndValidationPage from "@/presentation/pages/HistoryAndValidationPage";

/* Navegación por hash (#/fdc, #/defense, #/history, #/legacy, #/sala?s=<id>, #/v2, #/v2/live-lab?session=<id>). */
export function vistaActual() {
  const pathname = window.location.pathname || "";
  const hash = window.location.hash || "";
  if (hash.startsWith("#/v2/live-lab") || pathname.startsWith("/v2/live-lab")) {
    const query = hash.includes("?")
      ? hash.split("?")[1] || ""
      : window.location.search.replace(/^\?/, "");
    const params = new URLSearchParams(query);
    return {
      vista: "v2-live-lab",
      sessionId: params.get("session"),
    };
  }
  if (hash.startsWith("#/sala")) {
    const query = hash.split("?")[1] || "";
    const sid = new URLSearchParams(query).get("s");
    if (sid) return { vista: "sala", sesionId: sid };
  }
  if (hash.startsWith("#/defense")) {
    const query = hash.split("?")[1] || "";
    const params = new URLSearchParams(query);
    return {
      vista: "defense",
      sessionId: params.get("session"),
      fdcDocumentId: params.get("fdc"),
      juryProfile: params.get("jury"),
    };
  }
  if (hash.startsWith("#/history")) {
    const query = hash.split("?")[1] || "";
    const params = new URLSearchParams(query);
    return {
      vista: "history",
      evaluateSessionId: params.get("evaluate"),
      initialTab: params.get("tab") === "concordance" ? "concordance" : "history",
    };
  }
  if (hash.startsWith("#/v2")) {
    return { vista: "v2" };
  }
  if (hash.startsWith("#/legacy")) {
    return { vista: "legacy" };
  }
  return { vista: "fdc" };
}

export function navegar(hash) {
  window.location.hash = hash;
}

export default function App() {
  const [ruta, setRuta] = useState(vistaActual);

  useEffect(() => {
    const alCambiar = () => setRuta(vistaActual());
    window.addEventListener("hashchange", alCambiar);
    return () => window.removeEventListener("hashchange", alCambiar);
  }, []);

  const isLegacy = ruta.vista === "legacy" || ruta.vista === "sala";

  if (ruta.vista === "v2-live-lab") {
    return (
      <AuraV2LiveLabPage
        key={ruta.sessionId || "standalone-live-lab"}
        initialSessionId={ruta.sessionId}
        onBackToV1={() => {
          if (window.location.pathname !== "/") {
            window.history.replaceState(null, "", "/");
          }
          navegar("#/fdc");
        }}
        onBackToV2={() => {
          if (window.location.pathname !== "/") {
            window.history.replaceState(null, "", "/");
          }
          navegar("#/v2");
        }}
      />
    );
  }
  if (ruta.vista === "v2") {
    return (
      <AuraV2Page
        onBackToV1={() => navegar("#/fdc")}
        onOpenLiveLab={(sessionId) =>
          navegar(`#/v2/live-lab?session=${encodeURIComponent(sessionId)}`)
        }
      />
    );
  }

  return (
    <>
      <nav
        aria-label="Selector de entorno TutoIA"
        className="border-b border-slate-200 bg-white/95 px-4 py-2 text-xs text-slate-600"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <span className="font-medium text-slate-500">TutoIA · Plataforma UTS</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={ruta.vista === "fdc" ? "primary" : "ghost"}
              onClick={() => navegar("#/fdc")}
            >
              Módulo 1 · Análisis FDC
            </Button>
            <Button
              size="sm"
              variant={ruta.vista === "defense" ? "primary" : "ghost"}
              onClick={() => navegar("#/defense")}
            >
              Módulo 2 · Sala AURA
            </Button>
            <Button
              size="sm"
              variant={ruta.vista === "history" ? "primary" : "ghost"}
              onClick={() => navegar("#/history")}
            >
              Módulo 3 · Historial y Validación
            </Button>
            <Button
              size="sm"
              variant={isLegacy ? "secondary" : "ghost"}
              onClick={() => navegar("#/legacy")}
            >
              Prototipo Legacy
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navegar("#/v2")}
            >
              TutoIA V2 · AURA
            </Button>
          </div>
        </div>
      </nav>

      {ruta.vista === "sala" ? (
        <Sala key={ruta.sesionId} sesionId={ruta.sesionId} />
      ) : ruta.vista === "legacy" ? (
        <Landing />
      ) : ruta.vista === "defense" ? (
        <DefenseRoomPage
          key={`${ruta.sessionId || "active"}-${ruta.fdcDocumentId || "none"}-${ruta.juryProfile || "default"}`}
          initialParams={{
            sessionId: ruta.sessionId,
            fdcDocumentId: ruta.fdcDocumentId,
            juryProfile: ruta.juryProfile,
          }}
          onBackToFdc={() => navegar("#/fdc")}
          onOpenHumanValidation={(sid) =>
            navegar(`#/history?evaluate=${encodeURIComponent(sid)}`)
          }
        />
      ) : ruta.vista === "history" ? (
        <HistoryAndValidationPage
          key={`${ruta.evaluateSessionId || "list"}-${ruta.initialTab}`}
          initialEvaluateSessionId={ruta.evaluateSessionId}
          initialTab={ruta.initialTab}
          onOpenDefenseSession={(sid) =>
            navegar(`#/defense?session=${encodeURIComponent(sid)}`)
          }
        />
      ) : (
        <FdcIngestionPage
          onStartDefense={(documentId, juryProfile) =>
            navegar(`#/defense?fdc=${encodeURIComponent(documentId)}&jury=${juryProfile}`)
          }
        />
      )}
      <ZonaAvisos />
    </>
  );
}

import { useState, type FormEvent } from "react";
import {
  Activity,
  BookOpen,
  FlaskConical,
  Hand,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
} from "lucide-react";
import { AuraV2Shell } from "@/presentation/components/features/v2/AuraV2Shell";
import { AuraV2Sphere } from "@/presentation/components/features/v2/AuraV2Sphere";
import { useAuraV2LiveLab } from "@/presentation/hooks/useAuraV2LiveLab";

export interface AuraV2LiveLabPageProps {
  initialSessionId?: string | null;
  onBackToV1: () => void;
  onBackToV2: () => void;
}

export default function AuraV2LiveLabPage({
  initialSessionId = null,
  onBackToV1,
  onBackToV2,
}: AuraV2LiveLabPageProps) {
  const lab = useAuraV2LiveLab(initialSessionId);
  const [draftText, setDraftText] = useState("");
  const isBusy = lab.labStatus === "connecting" || lab.labStatus === "active";
  const hasSessionParam = Boolean(initialSessionId?.trim());
  const startDisabled =
    lab.labStatus === "loading" ||
    lab.labStatus === "disabled" ||
    (hasSessionParam && !lab.academicContext);

  const handleSendText = (event: FormEvent) => {
    event.preventDefault();
    if (!draftText.trim()) return;
    lab.sendTextTurn(draftText);
    setDraftText("");
  };

  const statusSubtitle =
    lab.labStatus === "disabled"
      ? "Feature flag V2_LIVE_ENABLED=false en el backend"
      : lab.labStatus === "connecting"
        ? "Conectando micrófono y canal WebSocket bidireccional"
        : lab.labStatus === "active"
          ? lab.isMuted
            ? "Micrófono silenciado · Puedes reactivarlo o escribir"
            : "Escucha continua activa · Puedes interrumpir a AURA en cualquier momento"
          : lab.labStatus === "ended"
            ? "Sesión experimental finalizada y recursos liberados"
            : "Laboratorio oral bidireccional aislado (sin calificación oficial)";

  return (
    <AuraV2Shell onBackToV1={onBackToV1} stageLabel="Laboratorio · AURA Live (5.5C)">
      <div className="flex w-full max-w-5xl flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-100">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              <strong>Modo experimental aislado (/v2/live-lab):</strong> prueba de voz bidireccional
              en tiempo real. No guarda sustentaciones ni altera calificaciones o flujo estable de V2.
            </span>
          </div>
          <button
            type="button"
            onClick={onBackToV2}
            className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 font-medium text-cyan-200 transition hover:bg-cyan-500/20"
          >
            Ir a AURA V2 estable
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Columna principal: Esfera AURA + Controles + Transcripción */}
          <section className="flex flex-col items-center rounded-2xl border border-slate-800/80 bg-slate-900/55 p-5 backdrop-blur-md lg:col-span-7">
            <AuraV2Sphere
              visualState={lab.visualState}
              telemetryRef={lab.telemetryRef}
              statusLabelOverride={
                lab.labStatus === "active"
                  ? lab.visualState === "hablando"
                    ? "AURA hablando en vivo"
                    : lab.visualState === "analizando"
                      ? "Procesando intervención"
                      : "AURA escuchando"
                  : lab.labStatus === "connecting"
                    ? "Conectando AURA Live"
                    : lab.labStatus === "disabled"
                      ? "AURA Live deshabilitado"
                      : "AURA Live Experimental"
              }
              statusSubtitleOverride={statusSubtitle}
            />

            {lab.errorMessage ? (
              <div
                role="alert"
                className="mt-4 flex w-full items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
                <span>{lab.errorMessage}</span>
              </div>
            ) : null}

            {/* Controles de sesión */}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {!isBusy ? (
                <button
                  type="button"
                  disabled={startDisabled}
                  onClick={() => void lab.startSession()}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Radio className="h-4 w-4" aria-hidden="true" />
                  <span>Iniciar sesión Live</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={lab.toggleMute}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                      lab.isMuted
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                        : "border-slate-700 bg-slate-800/80 text-slate-200 hover:border-slate-500"
                    }`}
                  >
                    {lab.isMuted ? (
                      <MicOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Mic className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                    )}
                    <span>{lab.isMuted ? "Reactivar micrófono" : "Silenciar micrófono"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={lab.manualInterrupt}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
                  >
                    <Hand className="h-4 w-4" aria-hidden="true" />
                    <span>Interrumpir</span>
                  </button>

                  <button
                    type="button"
                    onClick={lab.stopSession}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                  >
                    <PhoneOff className="h-4 w-4" aria-hidden="true" />
                    <span>Finalizar sesión</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => void lab.refreshStatus()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/80 px-3 py-2 text-xs text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Actualizar estado</span>
              </button>
            </div>

            {/* Turno de texto opcional dentro de la sesión Live */}
            <form onSubmit={handleSendText} className="mt-4 flex w-full gap-2">
              <input
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                disabled={lab.labStatus !== "active"}
                placeholder={
                  lab.labStatus === "active"
                    ? "Escribe un mensaje breve opcional para probar diálogo..."
                    : "Inicia la sesión Live para conversar por voz o texto"
                }
                className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={lab.labStatus !== "active" || !draftText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enviar</span>
              </button>
            </form>

            {/* Transcripciones en vivo */}
            <div className="mt-5 w-full rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Transcripción en tiempo real
              </h2>
              {lab.transcripts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aún no hay intervenciones registradas en esta sesión experimental.
                </p>
              ) : (
                <ul className="max-h-56 space-y-2 overflow-y-auto pr-1 text-xs">
                  {lab.transcripts.map((item) => (
                    <li
                      key={item.id}
                      className={`rounded-lg border px-3 py-2 ${
                        item.speaker === "aura"
                          ? "border-cyan-500/25 bg-cyan-950/20 text-cyan-100"
                          : "border-slate-700/70 bg-slate-900/70 text-slate-200"
                      }`}
                    >
                      <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-400">
                        <span className="flex items-center gap-1.5 font-semibold uppercase">
                          <span>{item.speaker === "aura" ? "AURA" : "Sustentante"}</span>
                          {item.interrupted ? (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-medium lowercase text-amber-200">
                              interrumpida
                            </span>
                          ) : null}
                        </span>
                        <span>{item.timestamp}</span>
                      </div>
                      <p className={item.isFinal ? "" : "italic opacity-80"}>{item.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* Columna lateral: Configuración ficticia + Métricas técnicas */}
          <aside className="flex flex-col gap-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-4 backdrop-blur-md">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  <Activity className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                  <span>Estado y métricas en vivo</span>
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    lab.backendStatus?.enabled
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {lab.backendStatus?.enabled ? "LIVE HABILITADO" : "DESHABILITADO"}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">Modelo</dt>
                  <dd className="mt-0.5 truncate font-mono text-slate-100">
                    {lab.metrics.modelUsed || lab.backendStatus?.model || "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">Voz / Idioma</dt>
                  <dd className="mt-0.5 truncate font-mono text-slate-100">
                    {lab.metrics.voiceUsed || lab.backendStatus?.voice || "—"} ·{" "}
                    {lab.backendStatus?.language || "es-CO"}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">Conexión inicial</dt>
                  <dd className="mt-0.5 font-mono text-cyan-200">
                    {lab.metrics.connectionMs !== null ? `${lab.metrics.connectionMs} ms` : "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">1er audio recibido</dt>
                  <dd className="mt-0.5 font-mono text-cyan-200">
                    {lab.metrics.firstAudioReceivedMs !== null
                      ? `${lab.metrics.firstAudioReceivedMs} ms`
                      : "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">1er audio reproducido</dt>
                  <dd className="mt-0.5 font-mono text-emerald-300">
                    {lab.metrics.firstAudioPlayedMs !== null
                      ? `${lab.metrics.firstAudioPlayedMs} ms`
                      : "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                  <dt className="text-[10px] text-slate-400">Interrupciones (barge-in)</dt>
                  <dd className="mt-0.5 font-mono text-amber-200">
                    {lab.metrics.interruptionsCount}
                  </dd>
                </div>
              </dl>

              <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 text-[11px] text-slate-300">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Consumo acumulado (tokens):</span>
                  <span className="font-mono text-slate-100">
                    {lab.metrics.usage.totalTokens} total
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                  <span>Entrada: {lab.metrics.usage.promptTokens}</span>
                  <span>Salida: {lab.metrics.usage.responseTokens}</span>
                  <span>Último: {lab.metrics.lastUsage.totalTokens}</span>
                </div>
                <div className="mt-1.5 flex justify-between border-t border-slate-800/80 pt-1 text-[10px] text-slate-400">
                  <span>Estudiante: {lab.metrics.userTurnsCount}</span>
                  <span>AURA: {lab.metrics.auraTurnsCount}</span>
                  <span>Señales prov.: {lab.metrics.providerTurnEvents}</span>
                </div>
                {lab.metrics.receivedLatencyStats.avgMs !== null ||
                lab.metrics.playedLatencyStats.avgMs !== null ? (
                  <div className="mt-1 flex justify-between border-t border-slate-800/80 pt-1 text-[10px] text-slate-400">
                    <span>
                      Recib. prom:{" "}
                      {lab.metrics.receivedLatencyStats.avgMs !== null
                        ? `${lab.metrics.receivedLatencyStats.avgMs} ms`
                        : "—"}
                      {lab.metrics.receivedLatencyStats.p95Ms !== null
                        ? ` (p95 ${lab.metrics.receivedLatencyStats.p95Ms})`
                        : ""}
                    </span>
                    <span>
                      Reprod. prom:{" "}
                      {lab.metrics.playedLatencyStats.avgMs !== null
                        ? `${lab.metrics.playedLatencyStats.avgMs} ms`
                        : "—"}
                      {lab.metrics.playedLatencyStats.p95Ms !== null
                        ? ` (p95 ${lab.metrics.playedLatencyStats.p95Ms})`
                        : ""}
                    </span>
                  </div>
                ) : null}
                {lab.metrics.contextPrepMs !== null ? (
                  <div className="mt-1 flex justify-between border-t border-slate-800/80 pt-1 text-[10px] text-slate-400">
                    <span>Prep. contexto académico:</span>
                    <span className="font-mono text-cyan-200">{lab.metrics.contextPrepMs} ms</span>
                  </div>
                ) : null}
              </div>
            </div>

            {lab.academicContext ? (
              <div className="rounded-2xl border border-cyan-500/35 bg-cyan-950/20 p-4 backdrop-blur-md">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-200">
                    <BookOpen className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                    <span>Sesión académica V2 vinculada</span>
                  </h2>
                  <span className="rounded-full border border-cyan-400/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-100">
                    Solo lectura
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-100">{lab.academicContext.projectTitle}</p>
                <p className="mt-1 text-[11px] text-slate-300">
                  Sustentantes: {lab.academicContext.authorsGreeting} · Jurado:{" "}
                  <span className="font-mono">{lab.academicContext.juryProfile}</span>
                </p>
                <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-cyan-300">
                    <span>
                      Eje activo ({lab.academicContext.activeQuestionIndex + 1}/
                      {lab.academicContext.totalQuestions}):{" "}
                      {lab.academicContext.activeThematicAxis}
                    </span>
                    <span>Historial: {lab.academicContext.historyTurnsCount} turnos</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-100">
                    {lab.academicContext.activeQuestionText}
                  </p>
                </div>
                <p className="mt-2.5 text-[10px] text-slate-400">
                  Esta prueba oral no califica, no avanza de eje ni altera el estado de tu sustentación V2.
                </p>
              </div>
            ) : !hasSessionParam ? (
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/55 p-4 backdrop-blur-md">
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Contexto ficticio de prueba
                </h2>
                <p className="mb-3 text-[11px] text-slate-400">
                  Usa datos ficticios para probar la fluidez conversacional sin cargar documentos reales.
                </p>
                <label className="block text-[11px] text-slate-300">
                  Título del proyecto ficticio
                  <input
                    type="text"
                    value={lab.projectTitle}
                    disabled={isBusy}
                    onChange={(e) => lab.setProjectTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </label>
                <label className="mt-3 block text-[11px] text-slate-300">
                  Resumen técnico breve
                  <textarea
                    rows={3}
                    value={lab.contextSummary}
                    disabled={isBusy}
                    onChange={(e) => lab.setContextSummary(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
                  />
                </label>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </AuraV2Shell>
  );
}

"use client";

import { EmojiTextArea } from "@/components/emoji-textarea";
import { useMemo, useRef, useState } from "react";
import { Button, Card, Input, Label, Select } from "@/components/ui";
import {
  BotFlow,
  FlowButton,
  FlowStep,
  MAX_JOURNEY_DAYS,
  StepTiming,
  formatTimingLabel,
  getStepTiming,
  newId,
  seedFlowFromBot,
} from "@/lib/bot-flow";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";

type PlanOption = {
  id: string;
  name: string;
  priceCents: number;
  durationDays: number;
  channelTitle: string | null;
};

type Props = {
  botId: string;
  botName: string;
  username: string | null;
  mode: string;
  initialFlow: BotFlow;
  plans: PlanOption[];
  onClose: () => void;
  onSaved?: (mode: string) => void;
};

function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function stepLabel(step: FlowStep) {
  if (step.type === "message") return "Mensagem";
  if (step.type === "wait") return "Espera";
  if (step.type === "plans") return "Produtos";
  return "Agenda";
}

function stepSummary(step: FlowStep, isStart: boolean) {
  if (isStart) return "/START · agora";
  if (step.type === "message" || step.type === "plans") {
    const timing = formatTimingLabel(getStepTiming(step));
    if (step.type === "message") {
      const t = (step.text || "").replace(/<[^>]+>/g, "").trim();
      return `${timing} · ${t.slice(0, 60) || "(sem texto)"}`;
    }
    return `${timing} · ${step.planIds.length || "todos"} plano(s)`;
  }
  if (step.type === "wait") return formatTimingLabel(getStepTiming(step));
  const days = step.daysOfWeek?.length === 7 ? "todos os dias" : `${step.daysOfWeek.length} dia(s)`;
  return `${String(step.cronHour).padStart(2, "0")}:${String(step.cronMinute).padStart(2, "0")} · ${days}`;
}

const DAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function TimingEditor({
  timing,
  onChange,
}: {
  timing: StepTiming;
  onChange: (t: StepTiming) => void;
}) {
  const t =
    timing.mode === "journey"
      ? ({
          mode: "delay" as const,
          amount: Math.max(1, timing.day || 1),
          unit: "days" as const,
          atHour: timing.hour,
          atMinute: timing.minute,
        } satisfies Extract<StepTiming, { mode: "delay" }>)
      : timing;

  const isDelay = t.mode === "delay";
  const showClock = isDelay && (t.unit === "days" || t.unit === "weeks");

  return (
    <div className="space-y-3 rounded-xl border border-[#9dff14]/25 bg-[#9dff14]/5 p-3">
      <div>
        <Label>Quando enviar</Label>
        <Select
          value={t.mode === "manual" ? "manual" : "delay"}
          onChange={(e) => {
            if (e.target.value === "manual") onChange({ mode: "manual" });
            else
              onChange({
                mode: "delay",
                amount: 2,
                unit: "hours",
                atHour: null,
                atMinute: null,
              });
          }}
        >
          <option value="manual">Manual (só por botão)</option>
          <option value="delay">Depois de um tempo (desde /START)</option>
        </Select>
      </div>

      {isDelay ? (
        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_1.2fr] gap-2">
            <div>
              <Label>Depois de</Label>
              <Input
                type="number"
                min={1}
                step={1}
                value={t.amount}
                onChange={(e) =>
                  onChange({
                    ...t,
                    amount: Math.max(1, Number(e.target.value || 1)),
                  })
                }
              />
            </div>
            <div>
              <Label>Unidade</Label>
              <Select
                value={t.unit === "weeks" ? "days" : t.unit}
                onChange={(e) => {
                  const unit = e.target.value as "minutes" | "hours" | "days";
                  if (unit === "days") {
                    onChange({
                      ...t,
                      unit,
                      atHour: t.atHour ?? 9,
                      atMinute: t.atMinute ?? 0,
                    });
                  } else {
                    onChange({
                      ...t,
                      unit,
                      atHour: null,
                      atMinute: null,
                    });
                  }
                }}
              >
                <option value="minutes">Minutos</option>
                <option value="hours">Horas</option>
                <option value="days">Dias</option>
              </Select>
            </div>
          </div>

          {showClock ? (
            <div className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-3">
              <Label>Às (horário de São Paulo)</Label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label>Hora</Label>
                  <Input
                    type="number"
                    min={0}
                    max={23}
                    value={t.atHour ?? 9}
                    onChange={(e) =>
                      onChange({
                        ...t,
                        atHour: Math.min(23, Math.max(0, Number(e.target.value || 0))),
                      })
                    }
                  />
                </div>
                <div>
                  <Label>Minuto</Label>
                  <Input
                    type="number"
                    min={0}
                    max={59}
                    value={t.atMinute ?? 0}
                    onChange={(e) =>
                      onChange({
                        ...t,
                        atMinute: Math.min(59, Math.max(0, Number(e.target.value || 0))),
                      })
                    }
                  />
                </div>
              </div>
              <p className="text-xs text-[#9dff14]/90">
                Ex.: Depois de {t.amount} dia{t.amount === 1 ? "" : "s"} às{" "}
                {String(t.atHour ?? 9).padStart(2, "0")}:
                {String(t.atMinute ?? 0).padStart(2, "0")} (São Paulo), contando do /START.
              </p>
            </div>
          ) : (
            <p className="text-xs text-white/45">
              Conta a partir do <strong className="text-white/70">/START</strong> do lead. Máx.{" "}
              {MAX_JOURNEY_DAYS} dias.
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-white/45">
          Só envia se o lead clicar em um botão que aponta pra cá.
        </p>
      )}
    </div>
  );
}

export function BotFlowEditor({
  botId,
  botName,
  username,
  mode,
  initialFlow,
  plans,
  onClose,
  onSaved,
}: Props) {
  const [flow, setFlow] = useState<BotFlow>(() => {
    const steps = initialFlow.steps;
    return {
      ...initialFlow,
      version: 2,
      entryStepId: steps[0]?.id || initialFlow.entryStepId,
    };
  });
  const [selectedId, setSelectedId] = useState(initialFlow.steps[0]?.id || initialFlow.entryStepId);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const messageTextRef = useRef<HTMLTextAreaElement>(null);

  const selected = useMemo(
    () => flow.steps.find((s) => s.id === selectedId) || null,
    [flow.steps, selectedId],
  );

  /** Posição 1 da fila = sempre /START */
  const isStart = (id: string) => flow.steps[0]?.id === id;

  function withFirstAsStart(steps: FlowStep[]): BotFlow {
    return {
      version: 2,
      steps,
      entryStepId: steps[0]?.id || "",
    };
  }

  function updateStep(id: string, patch: Partial<FlowStep> | FlowStep) {
    setFlow((f) =>
      withFirstAsStart(f.steps.map((s) => (s.id === id ? ({ ...s, ...patch } as FlowStep) : s))),
    );
  }

  function addStep(type: "message" | "plans" | "schedule") {
    let step: FlowStep;
    if (type === "message") {
      step = {
        id: newId("msg"),
        type: "message",
        text: "",
        mediaUrl: "",
        mediaType: "none",
        audioUrl: "",
        buttons: [],
        timing: { mode: "delay", amount: 1, unit: "days" },
        delaySeconds: 0,
      };
    } else if (type === "plans") {
      step = {
        id: newId("plans"),
        type: "plans",
        title: "Escolha um plano:",
        planIds: plans.map((p) => p.id),
        timing: { mode: "manual" },
      };
    } else {
      step = {
        id: newId("sch"),
        type: "schedule",
        cronHour: 20,
        cronMinute: 0,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        message: "🔥 Novidade de hoje...",
        planIds: [],
        audience: "all",
      };
    }
    setFlow((f) => withFirstAsStart([...f.steps, step]));
    setSelectedId(step.id);
  }

  function removeStep(id: string) {
    setFlow((f) => withFirstAsStart(f.steps.filter((s) => s.id !== id)));
    if (selectedId === id) {
      setSelectedId(flow.steps.find((s) => s.id !== id)?.id || "");
    }
  }

  function moveStep(id: string, dir: -1 | 1) {
    setFlow((f) => {
      const idx = f.steps.findIndex((s) => s.id === id);
      const next = idx + dir;
      if (idx < 0 || next < 0 || next >= f.steps.length) return f;
      const steps = [...f.steps];
      const [item] = steps.splice(idx, 1);
      steps.splice(next, 0, item);
      return withFirstAsStart(steps);
    });
  }

  function reorderStep(fromId: string, toId: string) {
    if (!fromId || !toId || fromId === toId) return;
    setFlow((f) => {
      const from = f.steps.findIndex((s) => s.id === fromId);
      const to = f.steps.findIndex((s) => s.id === toId);
      if (from < 0 || to < 0) return f;
      const steps = [...f.steps];
      const [item] = steps.splice(from, 1);
      steps.splice(to, 0, item);
      return withFirstAsStart(steps);
    });
  }

  function applyTextFormat(kind: "b" | "i" | "u" | "a") {
    if (!selected || selected.type !== "message") return;
    const el = messageTextRef.current;
    const value = selected.text || "";
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const picked = value.slice(start, end);
    const inner = picked || "texto";

    let open = "";
    let close = "";
    if (kind === "a") {
      const url = window.prompt("URL do link:", "https://");
      if (!url) return;
      const safe = url.replace(/"/g, "");
      open = `<a href="${safe}">`;
      close = "</a>";
    } else {
      open = `<${kind}>`;
      close = `</${kind}>`;
    }

    // Se já estiver envelopado com a mesma tag, remove (toggle)
    const already =
      kind !== "a" &&
      picked.startsWith(open) &&
      picked.endsWith(close) &&
      picked.length > open.length + close.length;
    const nextInner = already ? picked.slice(open.length, picked.length - close.length) : `${open}${inner}${close}`;
    const next = value.slice(0, start) + nextInner + value.slice(end);
    updateStep(selected.id, { text: next });

    requestAnimationFrame(() => {
      const box = messageTextRef.current;
      if (!box) return;
      box.focus();
      if (already) {
        box.setSelectionRange(start, start + nextInner.length);
      } else {
        const selStart = start + open.length;
        box.setSelectionRange(selStart, selStart + inner.length);
      }
    });
  }

  function addButton(stepId: string) {
    const btn: FlowButton = {
      id: newId("btn"),
      label: "Botão",
      action: "next",
      planId: null,
      url: null,
      nextStepId: null,
    };
    setFlow((f) =>
      withFirstAsStart(
        f.steps.map((s) =>
          s.id === stepId && s.type === "message"
            ? { ...s, buttons: [...(s.buttons || []), btn] }
            : s,
        ),
      ),
    );
  }

  async function uploadMedia(file: File, kind: "visual" | "audio") {
    if (!selected || selected.type !== "message") return;
    setUploading(true);
    setMsg("");
    try {
      const mime = file.type || "application/octet-stream";
      if (kind === "visual" && !mime.startsWith("image/") && !mime.startsWith("video/")) {
        setMsg("Mídia visual: use JPG, PNG, WEBP, GIF ou MP4/WEBM");
        return;
      }
      if (kind === "audio" && !mime.startsWith("audio/")) {
        setMsg("Áudio: use MP3, OGG, WAV ou M4A");
        return;
      }
      const signRes = await fetch("/api/uploads/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime, size: file.size }),
      });
      const sign = await signRes.json();
      if (!signRes.ok) {
        setMsg(sign.error || "Falha no upload");
        return;
      }
      const supabase = createSupabaseBrowser();
      const { error } = await supabase.storage
        .from("previas-media")
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: mime, upsert: false });
      if (error) {
        setMsg(error.message || "Falha ao enviar arquivo");
        return;
      }
      if (kind === "audio") {
        updateStep(selected.id, { audioUrl: sign.url } as Partial<FlowStep>);
      } else {
        updateStep(selected.id, {
          mediaUrl: sign.url,
          mediaType: sign.mediaType === "video" ? "video" : "photo",
        } as Partial<FlowStep>);
      }
    } catch {
      setMsg("Falha no upload");
    } finally {
      setUploading(false);
    }
  }

  async function save(publish: boolean) {
    setSaving(true);
    setMsg("");
    const payload: BotFlow = withFirstAsStart(flow.steps);
    const res = await fetch(`/api/bots/${botId}/flow/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flow: payload, draft: !publish }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setMsg(data.error || "Erro ao salvar fluxo");
      return;
    }
    setFlow(data.flow);
    setMsg(publish ? "Fluxo publicado no bot" : "Rascunho salvo");
    onSaved?.(publish ? "flow" : mode);
  }

  async function backToGuided() {
    setSaving(true);
    await fetch(`/api/bots/${botId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "guided" }),
    });
    setSaving(false);
    setMsg("Bot voltou ao modo guided");
    onSaved?.("guided");
  }

  function resetSeed() {
    const firstMsg = flow.steps.find(
      (s): s is Extract<FlowStep, { type: "message" }> => s.type === "message",
    );
    const seeded = seedFlowFromBot({
      startMessage: firstMsg?.text || "Olá!",
      ctaText: "Ver planos",
      ctaEnabled: true,
      planIds: plans.map((p) => p.id),
    });
    setFlow(seeded);
    setSelectedId(seeded.entryStepId);
  }

  return (
    <div className="mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Cadência · {botName}</h2>
          <p className="text-sm text-white/50">
            @{username || "—"} · modo {mode}
            {mode === "flow" ? " (ativo)" : " (rascunho até publicar)"} · até {MAX_JOURNEY_DAYS} dias
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
          <Button variant="secondary" onClick={backToGuided} disabled={saving}>
            Modo guided
          </Button>
          <Button variant="secondary" onClick={() => save(false)} disabled={saving}>
            Salvar
          </Button>
          <Button onClick={() => save(true)} disabled={saving}>
            {saving ? "Publicando..." : "Publicar fluxo"}
          </Button>
        </div>
      </div>

      {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}

      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_300px]">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-white">Timeline da jornada</h3>
            <button
              type="button"
              className="text-xs text-white/40 hover:text-white/70"
              onClick={resetSeed}
            >
              Reset seed
            </button>
          </div>

          <p className="text-[11px] text-white/40">Arraste os cards pra reordenar · posição 1 = /START</p>
          <div className="space-y-2">
            {flow.steps.map((step, idx) => {
              const active = step.id === selectedId;
              const start = isStart(step.id);
              const isDragging = draggingId === step.id;
              const isOver = dragOverId === step.id && draggingId !== step.id;
              return (
                <div
                  key={step.id}
                  draggable
                  onDragStart={(e) => {
                    setDraggingId(step.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", step.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverId !== step.id) setDragOverId(step.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverId === step.id) setDragOverId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const fromId = e.dataTransfer.getData("text/plain") || draggingId;
                    if (fromId) reorderStep(fromId, step.id);
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  onClick={() => setSelectedId(step.id)}
                  className={`w-full cursor-grab rounded-xl border px-3 py-3 text-left transition active:cursor-grabbing ${
                    isDragging ? "opacity-40" : ""
                  } ${
                    isOver
                      ? "border-[#9dff14] bg-[#9dff14]/15"
                      : active
                        ? "border-[#9dff14]/50 bg-[#9dff14]/10"
                        : "border-white/10 bg-black/20 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="select-none text-white/35"
                        title="Arrastar"
                        aria-hidden
                      >
                        ⠿
                      </span>
                      <div className="text-xs font-medium uppercase tracking-wide text-[#9dff14]/90">
                        {idx + 1}. {stepLabel(step)}
                      </div>
                    </div>
                    {start ? (
                      <span className="rounded-full bg-[#9dff14] px-2 py-0.5 text-[10px] font-semibold text-black">
                        /START
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 line-clamp-2 text-sm text-white/70">
                    {stepSummary(step, start)}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span
                      role="button"
                      tabIndex={0}
                      className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-white/60"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveStep(step.id, -1);
                      }}
                    >
                      ↑
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-white/60"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveStep(step.id, 1);
                      }}
                    >
                      ↓
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] text-red-300"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeStep(step.id);
                      }}
                    >
                      Remover
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2">
            <Button variant="secondary" className="w-full" onClick={() => addStep("message")}>
              + Mensagem
            </Button>
          </div>
        </Card>

        <Card>
          {!selected ? (
            <p className="text-sm text-white/50">Selecione um passo na timeline.</p>
          ) : selected.type === "message" ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-medium text-white">Mensagem</h3>
                {isStart(selected.id) ? (
                  <span className="rounded-full bg-[#9dff14] px-3 py-1 text-xs font-semibold text-black">
                    /START · posição 1
                  </span>
                ) : (
                  <span className="text-xs text-white/40">Suba com ↑ para virar /START</span>
                )}
              </div>

              {/* 1. MÍDIA */}
              <section className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">1. Mídia</h4>
                  {selected.mediaUrl ? (
                    <button
                      type="button"
                      className="text-xs text-red-300"
                      onClick={() =>
                        updateStep(selected.id, { mediaUrl: "", mediaType: "none" })
                      }
                    >
                      Remover
                    </button>
                  ) : null}
                </div>
                <p className="text-xs leading-relaxed text-white/50">
                  Foto: <strong className="text-white/70">JPG, PNG, WEBP ou GIF</strong> (até 10MB
                  recomendado).
                  <br />
                  Vídeo: <strong className="text-white/70">MP4 ou WEBM</strong> (até 50MB · H.264
                  preferível para Telegram).
                </p>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                  disabled={uploading}
                  className="block w-full cursor-pointer rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-sm text-white/80 file:mr-3 file:rounded-md file:border-0 file:bg-[#9dff14] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-black"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadMedia(file, "visual");
                    e.target.value = "";
                  }}
                />
                {selected.mediaUrl && selected.mediaType === "photo" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selected.mediaUrl}
                    alt=""
                    className="mt-2 max-h-48 rounded-lg border border-white/10 object-contain"
                  />
                ) : null}
                {selected.mediaUrl && selected.mediaType === "video" ? (
                  <video
                    src={selected.mediaUrl}
                    controls
                    className="mt-2 max-h-48 w-full rounded-lg border border-white/10"
                  />
                ) : null}
                <Input
                  placeholder="ou cole URL https://..."
                  value={selected.mediaUrl || ""}
                  onChange={(e) =>
                    updateStep(selected.id, {
                      mediaUrl: e.target.value,
                      mediaType: e.target.value
                        ? selected.mediaType === "none"
                          ? "photo"
                          : selected.mediaType
                        : "none",
                    })
                  }
                />
                <Select
                  value={
                    selected.mediaType === "photo" || selected.mediaType === "video"
                      ? selected.mediaType
                      : selected.mediaUrl
                        ? "photo"
                        : "none"
                  }
                  onChange={(e) =>
                    updateStep(selected.id, {
                      mediaType: e.target.value as "none" | "photo" | "video",
                    })
                  }
                >
                  <option value="none">Sem mídia visual</option>
                  <option value="photo">Foto</option>
                  <option value="video">Vídeo</option>
                </Select>
              </section>

              {/* 2. TEXTO OU ÁUDIO */}
              <section className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">2. Texto ou áudio</h4>
                  {selected.audioUrl ? (
                    <button
                      type="button"
                      className="text-xs text-red-300"
                      onClick={() => updateStep(selected.id, { audioUrl: "" })}
                    >
                      Remover áudio
                    </button>
                  ) : null}
                </div>
                <Label>Texto (formatação Telegram)</Label>
                <div className="mb-2 flex flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#0b1220] p-1.5">
                  {(
                    [
                      { kind: "b" as const, label: "N", title: "Negrito", className: "font-bold" },
                      { kind: "i" as const, label: "I", title: "Itálico", className: "italic" },
                      { kind: "u" as const, label: "U", title: "Sublinhado", className: "underline" },
                      { kind: "a" as const, label: "Link", title: "Inserir link", className: "" },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.kind}
                      type="button"
                      title={btn.title}
                      className={`min-w-8 rounded-md px-2.5 py-1.5 text-sm text-white/80 transition hover:bg-white/10 hover:text-white ${btn.className}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyTextFormat(btn.kind)}
                    >
                      {btn.label}
                    </button>
                  ))}
                  <span className="ml-1 text-[10px] text-white/35">
                    selecione o trecho e clique
                  </span>
                </div>
                <EmojiTextArea
                  ref={messageTextRef}
                  rows={5}
                  value={selected.text}
                  onChange={(e) => updateStep(selected.id, { text: e.target.value })}
                  placeholder="Escreva a legenda / mensagem..."
                />
                <div className="pt-1">
                  <Label>Ou envie um áudio (MP3)</Label>
                  <p className="mb-2 text-xs text-white/45">
                    Formatos: <strong className="text-white/65">MP3, OGG, WAV, M4A</strong> · até
                    50MB. Depois do upload você pode ouvir a prévia abaixo.
                  </p>
                  <input
                    type="file"
                    accept="audio/mpeg,audio/mp3,audio/ogg,audio/wav,audio/x-wav,audio/mp4,audio/webm,.mp3,.ogg,.wav,.m4a"
                    disabled={uploading}
                    className="block w-full cursor-pointer rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-sm text-white/80 file:mr-3 file:rounded-md file:border-0 file:bg-[#9dff14] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-black"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadMedia(file, "audio");
                      e.target.value = "";
                    }}
                  />
                  {selected.audioUrl ? (
                    <audio
                      controls
                      src={selected.audioUrl}
                      className="mt-3 w-full"
                      preload="metadata"
                    />
                  ) : null}
                </div>
              </section>

              {/* 3. BOTÕES */}
              <section className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">3. Botões</h4>
                  <Button variant="secondary" onClick={() => addButton(selected.id)}>
                    + Botão
                  </Button>
                </div>
                <p className="text-xs text-white/45">
                  Texto do botão + vincule a um produto (PIX) ou escolha outra ação.
                </p>
                {(selected.buttons || []).map((btn, i) => (
                  <div
                    key={btn.id}
                    className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220] p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-white/40">Botão {i + 1}</span>
                      <button
                        type="button"
                        className="text-xs text-red-300"
                        onClick={() =>
                          updateStep(selected.id, {
                            buttons: selected.buttons.filter((b) => b.id !== btn.id),
                          })
                        }
                      >
                        Remover
                      </button>
                    </div>
                    <div>
                      <Label>Texto do botão</Label>
                      <Input
                        value={btn.label}
                        onChange={(e) =>
                          updateStep(selected.id, {
                            buttons: selected.buttons.map((b) =>
                              b.id === btn.id ? { ...b, label: e.target.value } : b,
                            ),
                          })
                        }
                        placeholder="Ex: Quero o VIP 🔥"
                      />
                    </div>
                    <div>
                      <Label>Vincular produto</Label>
                      <Select
                        value={btn.action === "buy_plan" ? btn.planId || "" : ""}
                        onChange={(e) => {
                          const planId = e.target.value;
                          updateStep(selected.id, {
                            buttons: selected.buttons.map((b) =>
                              b.id === btn.id
                                ? planId
                                  ? {
                                      ...b,
                                      action: "buy_plan" as const,
                                      planId,
                                      nextStepId: null,
                                      url: null,
                                    }
                                  : {
                                      ...b,
                                      action: "next" as const,
                                      planId: null,
                                    }
                                : b,
                            ),
                          });
                        }}
                      >
                        <option value="">Sem produto (outra ação)</option>
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {formatBRL(p.priceCents)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {btn.action !== "buy_plan" || !btn.planId ? (
                      <div>
                        <Label>Ação alternativa</Label>
                        <Select
                          value={btn.action === "buy_plan" ? "next" : btn.action}
                          onChange={(e) =>
                            updateStep(selected.id, {
                              buttons: selected.buttons.map((b) =>
                                b.id === btn.id
                                  ? {
                                      ...b,
                                      action: e.target.value as FlowButton["action"],
                                      planId: null,
                                    }
                                  : b,
                              ),
                            })
                          }
                        >
                          <option value="next">Próximo passo</option>
                          <option value="show_plans">Ver planos</option>
                          <option value="url">Link externo</option>
                        </Select>
                      </div>
                    ) : null}
                    {btn.action === "next" ? (
                      <Select
                        value={btn.nextStepId || ""}
                        onChange={(e) =>
                          updateStep(selected.id, {
                            buttons: selected.buttons.map((b) =>
                              b.id === btn.id ? { ...b, nextStepId: e.target.value || null } : b,
                            ),
                          })
                        }
                      >
                        <option value="">Próximo da timeline</option>
                        {flow.steps
                          .filter((s) => s.id !== selected.id && s.type !== "schedule")
                          .map((s, idx) => (
                            <option key={s.id} value={s.id}>
                              {idx + 1}. {stepLabel(s)}
                            </option>
                          ))}
                      </Select>
                    ) : null}
                    {btn.action === "url" ? (
                      <Input
                        value={btn.url || ""}
                        onChange={(e) =>
                          updateStep(selected.id, {
                            buttons: selected.buttons.map((b) =>
                              b.id === btn.id ? { ...b, url: e.target.value } : b,
                            ),
                          })
                        }
                        placeholder="https://..."
                      />
                    ) : null}
                  </div>
                ))}
                {(selected.buttons || []).length === 0 ? (
                  <p className="text-sm text-white/40">Nenhum botão. Clique em + Botão.</p>
                ) : null}
              </section>

              {/* 4. HORÁRIO */}
              <section className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-4">
                <h4 className="text-sm font-semibold text-white">4. Horário de envio</h4>
                {isStart(selected.id) ? (
                  <p className="rounded-lg border border-white/10 bg-[#0b1220] px-3 py-2 text-sm text-white/60">
                    Esta é a mensagem do <strong className="text-white">/START</strong> — envia na
                    hora. Os próximos passos usam tempo relativo ou dia da jornada.
                  </p>
                ) : (
                  <TimingEditor
                    timing={getStepTiming(selected)}
                    onChange={(timing) =>
                      updateStep(selected.id, { timing } as Partial<FlowStep>)
                    }
                  />
                )}
              </section>
            </div>
          ) : selected.type === "plans" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-medium text-white">Produtos</h3>
                {isStart(selected.id) ? (
                  <span className="rounded-full bg-[#9dff14] px-3 py-1 text-xs font-semibold text-black">
                    /START · posição 1
                  </span>
                ) : (
                  <span className="text-xs text-white/40">Suba com ↑ para virar /START</span>
                )}
              </div>
              {!isStart(selected.id) ? (
                <TimingEditor
                  timing={getStepTiming(selected)}
                  onChange={(timing) => updateStep(selected.id, { timing } as Partial<FlowStep>)}
                />
              ) : null}
              <div>
                <Label>Título da lista</Label>
                <Input
                  value={selected.title || ""}
                  onChange={(e) => updateStep(selected.id, { title: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Planos vinculados</Label>
                {plans.map((p) => {
                  const checked = selected.planIds.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const planIds = e.target.checked
                            ? [...selected.planIds, p.id]
                            : selected.planIds.filter((id) => id !== p.id);
                          updateStep(selected.id, { planIds });
                        }}
                      />
                      <div>
                        <div className="text-sm text-white">{p.name}</div>
                        <div className="text-xs text-white/45">
                          {formatBRL(p.priceCents)} · {p.durationDays}d
                          {p.channelTitle ? ` · ${p.channelTitle}` : ""}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : selected.type === "schedule" ? (
            <div className="space-y-3">
              <h3 className="text-lg font-medium text-white">Agenda em massa</h3>
              <p className="text-xs text-white/45">
                Disparo para a audiência (não é cadência 1:1 do lead). A jornada do lead usa
                &quot;Quando enviar&quot; nas mensagens.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Hora (Brasília)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={23}
                    value={selected.cronHour}
                    onChange={(e) =>
                      updateStep(selected.id, { cronHour: Number(e.target.value || 0) })
                    }
                  />
                </div>
                <div>
                  <Label>Minuto</Label>
                  <Input
                    type="number"
                    min={0}
                    max={59}
                    value={selected.cronMinute}
                    onChange={(e) =>
                      updateStep(selected.id, { cronMinute: Number(e.target.value || 0) })
                    }
                  />
                </div>
              </div>
              <div>
                <Label>Dias da semana</Label>
                <div className="mt-1 flex flex-wrap gap-2">
                  {DAY_LABELS.map((label, dow) => {
                    const on = selected.daysOfWeek.includes(dow);
                    return (
                      <button
                        key={label}
                        type="button"
                        className={`rounded-lg px-2 py-1 text-xs ${
                          on ? "bg-[#9dff14] text-black" : "bg-white/10 text-white/60"
                        }`}
                        onClick={() => {
                          const daysOfWeek = on
                            ? selected.daysOfWeek.filter((d) => d !== dow)
                            : [...selected.daysOfWeek, dow];
                          updateStep(selected.id, {
                            daysOfWeek: daysOfWeek.length ? daysOfWeek : [dow],
                          });
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <Label>Mensagem</Label>
                <EmojiTextArea
                  rows={4}
                  value={selected.message}
                  onChange={(e) => updateStep(selected.id, { message: e.target.value })}
                />
              </div>
              <div>
                <Label>Audiência</Label>
                <Select
                  value={selected.audience}
                  onChange={(e) =>
                    updateStep(selected.id, {
                      audience: e.target.value as "all" | "leads" | "customers",
                    })
                  }
                >
                  <option value="all">Todos / leads</option>
                  <option value="customers">Clientes</option>
                </Select>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <h3 className="text-lg font-medium text-white">Espera (legado)</h3>
              <p className="text-sm text-white/50">
                Passos de espera antigos são migrados para &quot;Quando enviar&quot; da próxima
                mensagem. Remova este passo e configure o timing no próximo.
              </p>
              <Button variant="danger" onClick={() => removeStep(selected.id)}>
                Remover espera
              </Button>
            </div>
          )}
        </Card>

        <Card className="bg-[#0a121f]">
          <h3 className="mb-3 text-sm font-medium text-white/70">Preview Telegram</h3>
          <div className="rounded-2xl border border-white/10 bg-[#17212b] p-3">
            {selected && (selected.type === "message" || selected.type === "plans") ? (
              <div className="mb-2 text-[11px] text-[#9dff14]">
                {isStart(selected.id)
                  ? "/START · agora"
                  : formatTimingLabel(getStepTiming(selected))}
              </div>
            ) : null}
            {selected?.type === "message" ? (
              <div className="space-y-2">
                {selected.mediaType === "photo" && selected.mediaUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={selected.mediaUrl}
                    alt=""
                    className="max-h-40 w-full rounded-lg object-cover"
                  />
                ) : null}
                {selected.mediaType === "video" && selected.mediaUrl ? (
                  <video
                    src={selected.mediaUrl}
                    controls
                    className="max-h-40 w-full rounded-lg object-cover"
                  />
                ) : null}
                {selected.audioUrl ? (
                  <audio controls src={selected.audioUrl} className="w-full" preload="metadata" />
                ) : null}
                {selected.text ? (
                  <div className="whitespace-pre-wrap rounded-xl rounded-tl-sm bg-[#2b5278] px-3 py-2 text-sm text-white">
                    {selected.text.replace(/<[^>]+>/g, "")}
                  </div>
                ) : !selected.mediaUrl && !selected.audioUrl ? (
                  <div className="rounded-xl rounded-tl-sm bg-[#2b5278] px-3 py-2 text-sm text-white/60">
                    …
                  </div>
                ) : null}
                <div className="space-y-1">
                  {(selected.buttons || []).map((b) => (
                    <div
                      key={b.id}
                      className="rounded-lg border border-[#64b5ef]/40 bg-[#17212b] px-3 py-2 text-center text-sm text-[#64b5ef]"
                    >
                      {b.label}
                    </div>
                  ))}
                </div>
              </div>
            ) : selected?.type === "plans" ? (
              <div className="space-y-2">
                <div className="rounded-xl rounded-tl-sm bg-[#2b5278] px-3 py-2 text-sm text-white">
                  {selected.title || "Escolha um plano:"}
                </div>
                {(selected.planIds.length
                  ? plans.filter((p) => selected.planIds.includes(p.id))
                  : plans
                ).map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-[#64b5ef]/40 px-3 py-2 text-center text-sm text-[#64b5ef]"
                  >
                    {p.name} — {formatBRL(p.priceCents)}
                  </div>
                ))}
              </div>
            ) : selected?.type === "schedule" ? (
              <div className="space-y-2">
                <div className="text-xs text-[#9dff14]">
                  Agenda {String(selected.cronHour).padStart(2, "0")}:
                  {String(selected.cronMinute).padStart(2, "0")} BRT
                </div>
                <div className="whitespace-pre-wrap rounded-xl rounded-tl-sm bg-[#2b5278] px-3 py-2 text-sm text-white">
                  {selected.message}
                </div>
              </div>
            ) : (
              <p className="text-sm text-white/40">Sem preview</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

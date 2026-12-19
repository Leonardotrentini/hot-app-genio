"use client";

/**
 * Editor de Cadência — lê e grava a tabela flow_steps (a MESMA das ferramentas MCP).
 * Etapas novas e alterações feitas aqui ficam em rascunho até "Publicar fluxo".
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AbTesteEtapa } from "@/components/ab-teste-etapa";
import { BotoesEditor } from "@/components/botoes-editor";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { Badge, Button, Card, EmptyState, Input, Label, Select, Skeleton } from "@/components/ui";
import { TelegramPreview } from "@/components/telegram-preview";
import { toast } from "@/components/feedback";
import { BarChart3, CalendarX, Check, CircleCheck, Clock, Film, Hourglass, Image as ImageIcon, Layers, MessageCircle, MessageSquareText, Mic, Lock, MousePointerClick, Play, Plus, Rocket, ShoppingBag, ShoppingCart, Sparkles, Timer, Trash2, Undo2, Users, X, type LucideIcon } from "lucide-react";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";
import { confirmar } from "@/components/feedback";
import { FileDrop } from "@/components/file-drop";
import { limitarApagar, MidiaPicker, ProtecaoMidia, Switch } from "@/components/midia-picker";
import { ActionMenu } from "@/components/overlays";
import { StartMessageCampos, StartMessagePreview, StartMessageSalvar, useStartMessage, type StartConfig } from "@/components/start-message";
import { comDesconto, descontoDaEtapa, gatilhoComDesconto, limitarDesconto, MAX_DESCONTO, problemaDoBotao, rotuloBotao, textoPlanosPadrao, type Botao } from "@/lib/botoes";

const GATILHOS = ["start", "apos_start", "sem_compra", "apos_compra", "vencendo", "vencido", "x1"] as const;
type Gatilho = (typeof GATILHOS)[number];

const GATILHO_INFO: Record<Gatilho, { label: string; icone: LucideIcon; ajuda: string; base: string }> = {
  start: { label: "No /start", icone: Play, ajuda: "Atraso 0 sai na hora e substitui as boas-vindas.", base: "depois do /start" },
  apos_start: { label: "Depois do /start", icone: Clock, ajuda: "Para todo mundo que deu /start.", base: "depois do /start" },
  sem_compra: { label: "Sem compra", icone: ShoppingCart, ajuda: "Cancelada se a pessoa comprar antes.", base: "depois do /start" },
  apos_compra: { label: "Depois da compra", icone: CircleCheck, ajuda: "Conta a partir do pagamento.", base: "depois do pagamento" },
  vencendo: { label: "Acesso vencendo", icone: Hourglass, ajuda: "Sai ANTES do fim do acesso.", base: "antes de vencer" },
  vencido: { label: "Acesso vencido", icone: CalendarX, ajuda: "Cancelada se renovar.", base: "depois de vencer" },
  x1: {
    label: "No x1",
    icone: MessageCircle,
    ajuda:
      "Sai pela conta pessoal conectada ao bot, para quem chamou pelo link do anúncio de x1. Atraso até 23 h. " +
      "Links do bot e botões de plano abrem o bot, que mostra os planos e gera o PIX. Para se a pessoa comprar ou se você responder à mão.",
    base: "depois da 1ª mensagem",
  },
};

type Step = {
  id: string;
  gatilho: Gatilho;
  atrasoMinutos: number;
  atrasoSegundos?: number;
  texto: string;
  midiaId: string | null;
  botoes: Botao[];
  planos: string[];
  textoPlanos?: string;
  descontoPct?: number;
  audioUrl: string | null;
  ordem: number;
  ativo: boolean;
  publicado: boolean;
  alterado: boolean;
  excluirAoPublicar: boolean;
  testeAB?: boolean;
  spoiler: boolean;
  protegerConteudo: boolean;
  apagarAposSegundos: number | null;
};

/** Item selecionado quando a mensagem padrão do /start está aberta. */
const START_PADRAO = "start-padrao";

type Plan = { id: string; name: string; priceCents: number; isActive: boolean };
/** Resultado da etapa nos últimos 30 dias (vem de /api/flow-insights). */
type StepStats = { leads: number; aguardando: number; pix: number; vendas: number; bloqueios: number };
type Midia = { id: string; pasta: string; nome: string; tipo: string; ordem: number };
type Data = {
  bot: StartConfig & { id: string; name: string; username: string | null };
  steps: Step[];
  rascunhosPendentes: number;
  plans: Plan[];
  midias: Midia[];
};

const UNITS = [
  { v: "s", label: "segundos", f: 1 },
  { v: "min", label: "minutos", f: 60 },
  { v: "h", label: "horas", f: 3600 },
  { v: "d", label: "dias", f: 86400 },
] as const;
type Unit = (typeof UNITS)[number]["v"];

type Atraso = { atrasoMinutos: number; atrasoSegundos?: number };
const emSegundos = (a: Atraso) => a.atrasoMinutos * 60 + (a.atrasoSegundos ?? 0);
const deSegundos = (seg: number) => ({ atrasoMinutos: Math.floor(seg / 60), atrasoSegundos: seg % 60 });

function splitDelay(seg: number): { amount: number; unit: Unit } {
  if (seg === 0) return { amount: 0, unit: "min" };
  const u = [...UNITS].reverse().find((x) => seg % x.f === 0)!;
  return { amount: seg / u.f, unit: u.v };
}

export function formatDelay(atraso: Atraso, gatilho: Gatilho) {
  const seg = emSegundos(atraso);
  if (seg === 0) return gatilho === "start" || gatilho === "apos_start" ? "na hora" : gatilho === "vencendo" ? "no vencimento" : "na hora";
  const { amount, unit } = splitDelay(seg);
  const u = unit === "d" ? (amount === 1 ? "dia" : "dias") : unit === "s" ? (amount === 1 ? "segundo" : "segundos") : unit;
  return `${amount} ${u} ${GATILHO_INFO[gatilho].base}`;
}

/** Etapas que um botão pode abrir (as do x1 saem por outra conversa). */
export function etapasParaBotao(steps: Pick<Step, "id" | "gatilho" | "atrasoMinutos" | "atrasoSegundos" | "texto" | "publicado" | "excluirAoPublicar">[]) {
  return steps
    .filter((s) => s.gatilho !== "x1" && !s.excluirAoPublicar)
    .map((s) => ({
      id: s.id,
      publicado: s.publicado,
      rotulo: `${GATILHO_INFO[s.gatilho].label} · ${formatDelay(s, s.gatilho)} · ${strip(s.texto).slice(0, 30) || "sem texto"}`,
    }));
}

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const strip = (t: string) => t.replace(/<[^>]+>/g, "").trim();

export function FlowStepsEditor({ botId, onChanged }: { botId: string; onClose?: () => void; onChanged?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Step | null>(null);
  const [delay, setDelay] = useState<{ amount: number; unit: Unit }>({ amount: 0, unit: "min" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<Gatilho | "todos">("todos");
  const [stats, setStats] = useState<Map<string, StepStats>>(new Map());

  useEffect(() => {
    let alive = true;
    fetch(`/api/flow-insights?botId=${encodeURIComponent(botId)}&dias=30`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { etapas?: (StepStats & { stepId: string })[] } | null) => {
        if (alive && d?.etapas) setStats(new Map(d.etapas.map((e) => [e.stepId, e])));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [botId]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/bots/${botId}/flow-steps`);
    const d = await res.json();
    if (!res.ok) {
      avisar(false, d.error || "Erro ao carregar o fluxo");
      return null;
    }
    setData(d);
    return d as Data;
  }, [botId]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/bots/${botId}/flow-steps`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!alive) return;
        if (!ok) setMsg({ ok: false, text: d.error || "Erro ao carregar o fluxo" });
        else setData(d);
      });
    return () => {
      alive = false;
    };
  }, [botId]);

  const start = useStartMessage(botId, data?.bot ?? null, async () => {
    await load();
    onChanged?.();
  });
  const startAberto = selectedId === START_PADRAO;

  function select(step: Step | null) {
    setSelectedId(step?.id ?? null);
    setDraft(step ? { ...step, botoes: [...step.botoes], planos: [...step.planos] } : null);
    setDelay(splitDelay(step ? emSegundos(step) : 0));
    setMsg(null);
  }

  const visible = useMemo(
    () => (data?.steps || []).filter((s) => filter === "todos" || s.gatilho === filter),
    [data, filter],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of data?.steps || []) c[s.gatilho] = (c[s.gatilho] || 0) + 1;
    return c;
  }, [data]);
  const mediaById = useMemo(() => new Map((data?.midias || []).map((m) => [m.id, m])), [data]);
  /** arquivo enviado do computador: já aparece entre as mídias prontas */
  const midiaEnviada = (m: Midia) => setData((d) => (d ? { ...d, midias: [...d.midias.filter((x) => x.id !== m.id), m] } : d));
  const hasImmediateStart = (data?.steps || []).some(
    (s) => s.gatilho === "start" && emSegundos(s) === 0 && s.ativo && s.publicado && !s.excluirAoPublicar,
  );

  function avisar(ok: boolean, text: string) {
    if (!text) return;
    if (ok) toast.success(text);
    else toast.error(text);
  }

  async function call(url: string, init: RequestInit, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        avisar(false, d.error || "Erro");
        return null;
      }
      avisar(true, okText);
      return d;
    } finally {
      setBusy(false);
    }
  }

  async function addStep(gatilho: Gatilho) {
    if (!(await podeSair())) return;
    const d = await call(
      `/api/bots/${botId}/flow-steps`,
      { method: "POST", body: JSON.stringify({ gatilho, atrasoMinutos: 60, texto: "Nova mensagem" }) },
      "Etapa criada em rascunho",
    );
    if (!d) return;
    const fresh = await load();
    const created = fresh?.steps.find((s) => s.id === d.id);
    if (created) select(created);
  }

  /** "Nova mensagem": com um momento filtrado cria direto; em "Todos" pergunta quando ela sai. */
  function novaMensagem(className = "") {
    if (filter !== "todos") {
      return (
        <Button variant="secondary" size="sm" className={className} onClick={() => void addStep(filter)} disabled={busy}>
          <Plus className="h-3.5 w-3.5" /> Nova mensagem · {GATILHO_INFO[filter].label}
        </Button>
      );
    }
    return (
      <ActionMenu
        label="Nova mensagem: escolher quando ela sai"
        align="start"
        className={className}
        trigger={
          <span className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-white/[0.04] px-3 text-xs font-medium text-fg transition-colors hover:bg-white/[0.08]">
            <Plus className="h-3.5 w-3.5" /> Nova mensagem
          </span>
        }
        items={GATILHOS.map((g) => {
          const Icone = GATILHO_INFO[g].icone;
          return { label: GATILHO_INFO[g].label, icon: <Icone className="h-3.5 w-3.5" />, onSelect: () => void addStep(g), disabled: busy };
        })}
      />
    );
  }

  async function saveStep() {
    if (!draft) return;
    const problema = draft.botoes.map(problemaDoBotao).find(Boolean);
    if (problema) {
      avisar(false, problema);
      return;
    }
    const factor = UNITS.find((u) => u.v === delay.unit)!.f;
    const body = {
      gatilho: draft.gatilho,
      ...deSegundos(Math.max(0, Math.round(delay.amount * factor))),
      texto: draft.texto,
      midiaId: draft.midiaId,
      botoes: draft.botoes,
      planos: draft.planos,
      textoPlanos: draft.textoPlanos ?? "",
      descontoPct: descontoDaEtapa(draft),
      audioUrl: draft.audioUrl,
      ordem: draft.ordem,
      ativo: draft.ativo,
      spoiler: draft.spoiler,
      protegerConteudo: draft.protegerConteudo,
      apagarAposSegundos: limitarApagar(draft.apagarAposSegundos),
    };
    const d = await call(
      `/api/bots/${botId}/flow-steps/${draft.id}`,
      { method: "PATCH", body: JSON.stringify(body) },
      draft.publicado ? "Alteração salva no rascunho — publique para valer" : "Rascunho salvo",
    );
    if (!d) return;
    const fresh = await load();
    const s = fresh?.steps.find((x) => x.id === draft.id);
    if (s) select(s);
  }

  async function removeStep(undo = false) {
    if (!draft) return;
    if (!undo && !(await confirmar(draft.publicado ? { titulo: "Excluir esta etapa?", descricao: "Ela fica marcada e sai do fluxo quando você publicar.", acao: "Marcar para excluir", perigo: true } : { titulo: "Excluir esta etapa?", descricao: "É um rascunho: some na hora.", acao: "Excluir", perigo: true }))) return;
    const d = await call(
      `/api/bots/${botId}/flow-steps/${draft.id}${undo ? "?desfazer=1" : ""}`,
      { method: "DELETE" },
      undo ? "Exclusão desfeita" : draft.publicado ? "Marcada para excluir ao publicar" : "Etapa excluída",
    );
    if (!d) return;
    const fresh = await load();
    select(fresh?.steps.find((x) => x.id === draft.id) || null);
  }

  async function publish() {
    if (!(await confirmar({ titulo: "Publicar o fluxo?", descricao: "As etapas em rascunho passam a valer para os próximos leads.", acao: "Publicar" }))) return;
    const d = await call(`/api/bots/${botId}/flow-steps/publish`, { method: "POST" }, "");
    if (!d) return;
    toast.success("Fluxo publicado", { descricao: `Fluxo publicado: ${d.publicadas} nova(s), ${d.alteradas} alterada(s), ${d.excluidas} excluída(s)${d.enviosCancelados ? ` · ${d.enviosCancelados} envio(s) cancelado(s)` : ""}.` });
    const fresh = await load();
    if (!startAberto) select(fresh?.steps.find((x) => x.id === selectedId) || null);
    onChanged?.();
  }

  async function discard() {
    if (!(await confirmar({ titulo: "Descartar o rascunho?", descricao: "Etapas novas somem e alterações pendentes são desfeitas.", acao: "Descartar", perigo: true }))) return;
    const d = await call(`/api/bots/${botId}/flow-steps/discard`, { method: "POST" }, "Rascunho descartado");
    if (!d) return;
    const fresh = await load();
    if (!startAberto) select(fresh?.steps.find((x) => x.id === selectedId) || null);
    onChanged?.();
  }

  async function uploadAudio(file: File) {
    if (!draft) return;
    // no Windows o .ogg às vezes vem sem tipo: sem isso ele subiria como .mp3 e sairia como arquivo, não como voz
    const mime = file.type || (/\.(ogg|oga|opus)$/i.test(file.name) ? "audio/ogg" : "audio/mpeg");
    if (!mime.startsWith("audio/")) {
      avisar(false, "Áudio: use MP3, OGG, WAV ou M4A");
      return;
    }
    setBusy(true);
    try {
      const signRes = await fetch("/api/uploads/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime, size: file.size }),
      });
      const sign = await signRes.json();
      if (!signRes.ok) throw new Error(sign.error || "Falha no upload");
      const { error } = await createSupabaseBrowser()
        .storage.from("previas-media")
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: mime, upsert: false });
      if (error) throw new Error(error.message);
      setDraft({ ...draft, audioUrl: sign.url });
      avisar(true, "Áudio anexado — clique em Salvar etapa");
    } catch (e) {
      avisar(false, e instanceof Error ? e.message : "Falha no upload");
    } finally {
      setBusy(false);
    }
  }

  const atraso = deSegundos(Math.round(delay.amount * UNITS.find((u) => u.v === delay.unit)!.f));
  const original = draft ? data?.steps.find((s) => s.id === draft.id) : undefined;
  const sujo =
    !!draft &&
    !!original &&
    (JSON.stringify({ ...draft, ...atraso }) !== JSON.stringify({ ...original, ...deSegundos(emSegundos(original)) }));

  /** Confirma antes de perder edição não salva (da etapa ou da mensagem do /start). */
  async function podeSair() {
    if (!sujo && !start.sujo) return true;
    if (!(await confirmar({ titulo: "Descartar as alterações?", descricao: "Esta mensagem tem mudanças que não foram salvas.", acao: "Descartar", cancelar: "Continuar editando", perigo: true }))) return false;
    start.descartar();
    return true;
  }

  async function trocarEtapa(s: Step) {
    if (s.id === selectedId || !(await podeSair())) return;
    select(s);
  }

  async function abrirStart() {
    if (startAberto || !(await podeSair())) return;
    select(null);
    setSelectedId(START_PADRAO);
  }

  // Ctrl/⌘+S salva a mensagem aberta
  const salvarRef = useRef(saveStep);
  useEffect(() => {
    salvarRef.current = startAberto ? start.salvar : saveStep;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void salvarRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!data) {
    return msg && !msg.ok ? (
      <Card>
        <p className="text-sm text-red-300">{msg.text}</p>
      </Card>
    ) : (
      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_340px]">
        <Skeleton className="h-[520px]" />
        <Skeleton className="h-[520px]" />
        <Skeleton className="hidden h-[520px] xl:block" />
      </div>
    );
  }

  const pend = data.rascunhosPendentes;
  const desconto = draft ? descontoDaEtapa(draft) : 0;
  const planosComDesconto = data.plans.map((p) => ({ ...p, priceCents: comDesconto(p.priceCents, desconto) }));
  const oferecePlanos = !!draft && (draft.planos.length > 0 || draft.botoes.some((b) => b.tipo === "plano" || b.tipo === "mostrar_planos"));
  const planosPreview = draft
    ? planosComDesconto.filter((p) => draft.planos.includes(p.id)).map((p) => ({ nome: p.name, preco: brl(p.priceCents) }))
    : [];
  const midiaPreview = draft?.midiaId ? (mediaById.get(draft.midiaId) ?? { tipo: "photo", nome: "mídia" }) : null;

  return (
    <div className="space-y-4">
      {/* barra de status do fluxo */}
      <div className="sticky top-14 z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/90 px-4 py-2.5 shadow-[var(--shadow-card)] backdrop-blur-xl lg:top-3">
        <div className="flex min-w-0 items-center gap-3 text-sm">
          {pend ? (
            <Badge tone="warning" dot>
              {pend} alteração(ões) em rascunho
            </Badge>
          ) : (
            <Badge tone="success" dot>
              Tudo publicado
            </Badge>
          )}
          <span className="hidden text-xs text-fg-3 sm:inline">
            {data.steps.length} etapas · mesmas etapas do Claude (MCP)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/fluxo-insights?botId=${encodeURIComponent(botId)}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-white/[0.06] hover:text-fg"
          >
            <BarChart3 className="h-3.5 w-3.5" /> Insights
          </Link>
          {pend ? (
            <Button size="sm" variant="ghost" onClick={discard} disabled={busy}>
              Descartar
            </Button>
          ) : null}
          <Button size="sm" variant="accent" onClick={publish} disabled={busy || !pend}>
            <Rocket className="h-3.5 w-3.5" /> {pend ? `Publicar (${pend})` : "Publicado"}
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)] 2xl:grid-cols-[340px_minmax(0,1fr)_360px]">
        {/* ---------------- linha do tempo ---------------- */}
        <Card flush className="lg:sticky lg:top-[7.5rem]">
          <div className="space-y-3 border-b border-line p-3">
            <div role="group" aria-label="Filtrar mensagens pelo momento" className="-mx-1 grid grid-cols-2 gap-0.5">
              {(["todos", ...GATILHOS] as const).map((g) => {
                const n = g === "todos" ? data.steps.length : counts[g] || 0;
                const on = filter === g;
                const Icone = g === "todos" ? Layers : GATILHO_INFO[g].icone;
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFilter(g)}
                    className={`flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-xs transition-colors ${
                      on ? "bg-accent/10 text-accent" : "text-fg-2 hover:bg-white/[0.05] hover:text-fg"
                    }`}
                  >
                    <Icone className={`h-3.5 w-3.5 shrink-0 ${on ? "" : "text-fg-4"}`} strokeWidth={1.75} />
                    <span className="flex-1 truncate text-left">{g === "todos" ? "Todos" : GATILHO_INFO[g].label}</span>
                    <span className={`text-2xs tabular-nums ${on ? "text-accent/70" : n ? "text-fg-3" : "text-fg-4"}`}>{n}</span>
                  </button>
                );
              })}
            </div>
            {novaMensagem("w-full")}
          </div>
          <div className="max-h-[max(16rem,calc(100vh-23rem))] overflow-y-auto px-3 py-2">
            {filter === "todos" || filter === "start" ? (
              <>
                <TituloGrupo gatilho="start" />
                <button
                  type="button"
                  onClick={() => void abrirStart()}
                  className={`mb-1.5 flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                    startAberto ? "border-accent/40 bg-accent/[0.06]" : "border-line hover:bg-white/[0.03]"
                  } ${hasImmediateStart ? "opacity-60" : ""}`}
                >
                  <Play className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${startAberto ? "text-accent" : "text-fg-3"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className={`text-2xs font-medium ${startAberto ? "text-accent" : "text-fg-3"}`}>Mensagem padrão</span>
                      {hasImmediateStart ? <Badge>substituída</Badge> : <Badge tone="success">na hora</Badge>}
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-fg">{strip(data.bot.startMessage) || "(sem texto)"}</span>
                    {data.bot.startMediaId ? (
                      <span className="mt-1 flex items-center gap-1 text-2xs text-fg-4">
                        <ImageIcon className="h-3 w-3 shrink-0" />
                        <span className="truncate">{mediaById.get(data.bot.startMediaId)?.nome ?? "mídia"}</span>
                      </span>
                    ) : null}
                  </span>
                </button>
              </>
            ) : null}
            {visible.length === 0 && filter !== "start" ? <p className="py-8 text-center text-xs text-fg-3">Nenhuma etapa aqui.</p> : null}
            {visible.map((s, i) => {
              const prev = visible[i - 1];
              const m = s.midiaId ? mediaById.get(s.midiaId) : null;
              const st = stats.get(s.id);
              const ativo = s.id === selectedId;
              const ultimoDoGrupo = visible[i + 1]?.gatilho !== s.gatilho;
              return (
                <div key={s.id}>
                  {prev?.gatilho !== s.gatilho && s.gatilho !== "start" ? <TituloGrupo gatilho={s.gatilho} /> : null}
                  <div className="relative pl-5">
                    {/* trilho da linha do tempo */}
                    {!ultimoDoGrupo ? <span className="absolute top-4 bottom-[-6px] left-[5px] w-px bg-line-strong" /> : null}
                    <span
                      className={`absolute top-[13px] left-0 h-[11px] w-[11px] rounded-full border-2 ${
                        ativo
                          ? "border-accent bg-accent"
                          : !s.publicado || s.alterado
                            ? "border-amber-300 bg-canvas"
                            : !s.ativo
                              ? "border-fg-4 bg-canvas"
                              : "border-white/40 bg-canvas"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => void trocarEtapa(s)}
                      className={`mb-1.5 w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                        ativo ? "border-accent/40 bg-accent/[0.06]" : "border-transparent hover:bg-white/[0.03]"
                      } ${s.excluirAoPublicar ? "opacity-45 line-through" : ""} ${!s.ativo ? "opacity-60" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-2xs font-medium tabular-nums ${ativo ? "text-accent" : "text-fg-3"}`}>
                          {formatDelay(s, s.gatilho)}
                        </span>
                        <span className="flex gap-1">
                          {!s.publicado ? <Badge tone="warning">rascunho</Badge> : s.alterado ? <Badge tone="warning">alterada</Badge> : null}
                          {!s.ativo ? <Badge>inativa</Badge> : null}
                          {s.testeAB ? <Badge tone="info">A/B</Badge> : null}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-sm text-fg">{strip(s.texto) || <span className="text-fg-4">(sem texto)</span>}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-fg-4">
                        {m || s.midiaId ? (
                          <span className="inline-flex items-center gap-1">
                            {m?.tipo === "video" ? <Film className="h-3 w-3" /> : <ImageIcon className="h-3 w-3" />}
                            <span className="max-w-[120px] truncate">{m ? m.nome : "mídia"}</span>
                          </span>
                        ) : null}
                        {s.midiaId && s.spoiler ? (
                          <span className="inline-flex items-center gap-1" title="Spoiler (faíscas)">
                            <Sparkles className="h-3 w-3" />
                          </span>
                        ) : null}
                        {s.midiaId && s.protegerConteudo ? (
                          <span className="inline-flex items-center gap-1" title="Conteúdo protegido">
                            <Lock className="h-3 w-3" />
                          </span>
                        ) : null}
                        {s.midiaId && s.apagarAposSegundos != null ? (
                          <span className="inline-flex items-center gap-1" title="Apaga a mídia sozinha">
                            <Timer className="h-3 w-3" /> {s.apagarAposSegundos}s
                          </span>
                        ) : null}
                        {s.audioUrl ? (
                          <span className="inline-flex items-center gap-1">
                            <Mic className="h-3 w-3" /> áudio
                          </span>
                        ) : null}
                        {s.planos.length ? (
                          <span className="inline-flex items-center gap-1">
                            <ShoppingBag className="h-3 w-3" /> {s.planos.length}
                          </span>
                        ) : null}
                        {s.botoes.length ? (
                          <span className="inline-flex items-center gap-1">
                            <MousePointerClick className="h-3 w-3" /> {s.botoes.length}
                          </span>
                        ) : null}
                        {st && (st.leads || st.vendas) ? (
                          <span className="ml-auto inline-flex items-center gap-2 tabular-nums" title="Últimos 30 dias">
                            <span className="inline-flex items-center gap-0.5">
                              <Users className="h-3 w-3" /> {st.leads}
                            </span>
                            {st.vendas ? <span className="text-accent">{st.vendas} venda(s)</span> : null}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* ---------------- editor ---------------- */}
        <div className="min-w-0 space-y-4">
          {startAberto ? (
            <>
              <Card flush>
                <div className="border-b border-line px-5 py-3.5">
                  <h3 className="text-sm font-medium text-fg">Mensagem padrão do /start</h3>
                  <p className="mt-1 text-xs text-fg-3">
                    {hasImmediateStart
                      ? "Não está saindo: a etapa “No /start” com atraso 0 entra no lugar dela."
                      : "Primeira resposta do bot para quem dá /start. É a mesma de Configurações."}
                  </p>
                </div>
                <div className="p-5">
                  <StartMessageCampos
                    botId={botId}
                    form={start}
                    midias={data.midias}
                    planos={data.plans}
                    etapas={etapasParaBotao(data.steps)}
                    onEnviada={midiaEnviada}
                  />
                </div>
                <div className="border-t border-line bg-white/[0.015] px-5 py-3">
                  <StartMessageSalvar form={start} />
                </div>
              </Card>
              <div className="2xl:hidden">
                <StartMessagePreview botId={botId} form={start} midias={data.midias} planos={data.plans} botName={data.bot.name} />
              </div>
            </>
          ) : !draft ? (
            <Card>
              <EmptyState
                icon={<MessageSquareText className="h-4 w-4" />}
                title="Escolha uma etapa"
                description="Clique numa mensagem da linha do tempo para editar, ou crie uma nova."
                action={novaMensagem()}
              />
            </Card>
          ) : (
            <>
              <Card flush>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-sm font-medium text-fg">{formatDelay(atraso, draft.gatilho)}</h3>
                    {draft.publicado ? (
                      draft.alterado ? <Badge tone="warning">alteração pendente</Badge> : <Badge tone="success">publicada</Badge>
                    ) : (
                      <Badge tone="warning">rascunho</Badge>
                    )}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
                    <Switch checked={draft.ativo} onChange={(v) => setDraft({ ...draft, ativo: v })} />
                    {draft.ativo ? "Ativa" : "Inativa"}
                  </label>
                </div>

                <div className="space-y-5 p-5">
                  <section>
                    <div className="grid gap-3 sm:grid-cols-[1fr_110px_130px]">
                      <div>
                        <Label>Gatilho</Label>
                        <Select value={draft.gatilho} onChange={(e) => setDraft({ ...draft, gatilho: e.target.value as Gatilho })}>
                          {GATILHOS.map((g) => (
                            <option key={g} value={g}>
                              {GATILHO_INFO[g].label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label>Atraso</Label>
                        <Input
                          type="number"
                          min={0}
                          value={delay.amount}
                          onChange={(e) => setDelay({ ...delay, amount: Math.max(0, Number(e.target.value) || 0) })}
                        />
                      </div>
                      <div>
                        <Label>Unidade</Label>
                        <Select value={delay.unit} onChange={(e) => setDelay({ ...delay, unit: e.target.value as Unit })}>
                          {UNITS.map((u) => (
                            <option key={u.v} value={u.v}>
                              {u.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-fg-3">
                      {GATILHO_INFO[draft.gatilho].ajuda}{" "}
                      {atraso.atrasoSegundos
                        ? "Com segundos, a mensagem pode sair perto das outras (pelo menos 5 s entre elas). No horário de silêncio do bot, ela espera o fim dele."
                        : "O bot manda no máximo 1 etapa por minuto para cada pessoa."}
                    </p>
                  </section>

                  <section>
                    <Label>Mensagem</Label>
                    <EmojiTextArea formatar rows={6} style={{ fieldSizing: "content", minHeight: 150, maxHeight: 420 }} value={draft.texto} onChange={(e) => setDraft({ ...draft, texto: e.target.value })} />
                    <p className="mt-1.5 text-2xs text-fg-4">
                      HTML do Telegram (&lt;b&gt;, &lt;i&gt;, &lt;a href&gt;…). Variáveis: {"{nome}"}, {"{plano}"}, {"{valor}"}.
                    </p>
                  </section>

                  <section className="space-y-5">
                    <div>
                      <Label>Mídia</Label>
                      <MidiaPicker
                        botId={botId}
                        midias={data.midias}
                        value={draft.midiaId}
                        // o envio pode terminar depois de outras edições na mesma etapa
                        onChange={(midiaId) => setDraft((d) => (d?.id === draft.id ? { ...d, midiaId } : d))}
                        onEnviada={midiaEnviada}
                      />
                      <p className="mt-1.5 text-2xs text-fg-4">
                        {data.midias.length} prontas neste bot ·{" "}
                        <Link href="/library" target="_blank" className="text-fg-3 underline-offset-2 hover:text-accent hover:underline">
                          enviar mais ↗
                        </Link>
                      </p>
                    </div>
                    <div>
                      <Label>Áudio depois da mensagem</Label>
                      {draft.audioUrl ? (
                        <div className="flex h-9 items-center gap-2">
                          <audio controls src={draft.audioUrl} className="h-8 min-w-0 flex-1" />
                          <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, audioUrl: null })} aria-label="Remover áudio">
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <FileDrop
                          compact
                          label={busy ? "Enviando…" : "Escolher áudio"}
                          hint="opcional"
                          accept="audio/*"
                          disabled={busy}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadAudio(f);
                            e.target.value = "";
                          }}
                        />
                      )}
                    </div>
                  </section>

                  {draft.midiaId ? (
                    <section>
                      <Label>Efeitos da mídia</Label>
                      <ProtecaoMidia value={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
                    </section>
                  ) : null}

                  {gatilhoComDesconto(draft.gatilho) ? (
                    <section>
                      <Label>Desconto para renovar</Label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[0, 10, 20, 30, 50].map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={desconto === v}
                            onClick={() => setDraft({ ...draft, descontoPct: v })}
                            className={`inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors ${
                              desconto === v
                                ? "border-accent/40 bg-accent/10 text-accent"
                                : "border-line-strong text-fg-2 hover:border-white/20 hover:text-fg"
                            }`}
                          >
                            {v ? `${v}%` : "Sem desconto"}
                          </button>
                        ))}
                        <div className="ml-1 flex items-center gap-1.5 text-xs text-fg-3">
                          <Input
                            type="number"
                            min={0}
                            max={MAX_DESCONTO}
                            aria-label="Desconto em porcentagem"
                            className="w-20"
                            value={desconto || ""}
                            placeholder="outro"
                            onChange={(e) => setDraft({ ...draft, descontoPct: limitarDesconto(e.target.value) })}
                          />
                          %
                        </div>
                      </div>
                      {desconto && !oferecePlanos ? (
                        <p className="mt-1.5 text-2xs text-amber-300">Marque um plano abaixo ou use um botão de plano: sem isso, o desconto não aparece.</p>
                      ) : (
                        <p className="mt-1.5 text-2xs text-fg-4">Vale só nos planos e botões desta mensagem. O PIX já sai com o valor menor.</p>
                      )}
                    </section>
                  ) : null}

                  <section>
                    <Label>Planos mostrados depois</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {data.plans.length === 0 ? <span className="text-xs text-fg-3">Nenhum plano neste bot.</span> : null}
                      {data.plans.map((p) => {
                        const on = draft.planos.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              setDraft({ ...draft, planos: on ? draft.planos.filter((x) => x !== p.id) : [...draft.planos, p.id] })
                            }
                            className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors ${
                              on
                                ? "border-accent/40 bg-accent/10 text-accent"
                                : "border-line-strong text-fg-2 hover:border-white/20 hover:text-fg"
                            } ${p.isActive ? "" : "opacity-50"}`}
                          >
                            {on ? <Check className="h-3 w-3" /> : null}
                            {p.name}
                            <span className={on ? "text-accent/70" : "text-fg-4"}>
                              {desconto ? <s className="mr-1 opacity-60">{brl(p.priceCents)}</s> : null}
                              {brl(comDesconto(p.priceCents, desconto))}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {draft.planos.length ? (
                      <div className="mt-3">
                        <Label>Texto acima dos planos</Label>
                        <EmojiTextArea
                          rows={2}
                          maxLength={1000}
                          aria-label="Texto acima dos planos"
                          placeholder={textoPlanosPadrao(desconto)}
                          style={{ fieldSizing: "content", minHeight: 64, maxHeight: 240 }}
                          value={draft.textoPlanos ?? ""}
                          onChange={(e) => setDraft({ ...draft, textoPlanos: e.target.value })}
                        />
                        <p className="mt-1.5 text-2xs text-fg-4">Em branco, sai “{textoPlanosPadrao(desconto)}”. Aceita a mesma formatação e variáveis da mensagem.</p>
                      </div>
                    ) : null}
                  </section>

                  <section>
                    <Label>Botões</Label>
                    <BotoesEditor
                      value={draft.botoes}
                      onChange={(botoes) => setDraft({ ...draft, botoes })}
                      planos={planosComDesconto}
                      etapas={etapasParaBotao(data.steps.filter((s) => s.id !== draft.id))}
                    />
                  </section>

                  <section className="flex items-end gap-3">
                    <div className="w-24">
                      <Label>Posição</Label>
                      <Input
                        type="number"
                        min={0}
                        value={draft.ordem}
                        onChange={(e) => setDraft({ ...draft, ordem: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </div>
                    <p className="pb-2 text-xs text-fg-4">Desempate entre etapas com o mesmo atraso (menor sai primeiro).</p>
                  </section>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white/[0.015] px-5 py-3">
                  {draft.excluirAoPublicar ? (
                    <Button size="sm" variant="secondary" onClick={() => removeStep(true)} disabled={busy}>
                      <Undo2 className="h-3.5 w-3.5" /> Desfazer exclusão
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" className="!text-red-300 hover:!bg-red-500/10" onClick={() => removeStep(false)} disabled={busy}>
                      <Trash2 className="h-3.5 w-3.5" /> Excluir etapa
                    </Button>
                  )}
                  <div className="flex items-center gap-3">
                    <span className="hidden text-2xs text-fg-4 sm:inline">
                      {sujo ? <span className="text-amber-300">● alterações não salvas</span> : "Ctrl+S salva"}
                    </span>
                    <Button size="sm" onClick={saveStep} loading={busy} disabled={!sujo && !busy}>
                      Salvar etapa
                    </Button>
                  </div>
                </div>
              </Card>

              {/* prévia em telas médias (abaixo do editor) */}
              <div className="2xl:hidden">
                <PreviewBloco
                  botName={data.bot.name}
                  draft={draft}
                  midia={midiaPreview}
                  planos={planosPreview}
                  plans={data.plans}
                />
              </div>

              {draft.publicado && !draft.excluirAoPublicar ? (
                <AbTesteEtapa
                  key={draft.id}
                  botId={botId}
                  stepId={draft.id}
                  base={{ texto: draft.texto, midiaId: draft.midiaId, planos: draft.planos }}
                  midias={data.midias}
                  onEnviada={midiaEnviada}
                  plans={data.plans}
                  onChanged={() => {
                    void load();
                    onChanged?.();
                  }}
                />
              ) : null}
            </>
          )}
        </div>

        {/* ---------------- prévia (telas largas) ---------------- */}
        <div className="hidden 2xl:sticky 2xl:top-[7.5rem] 2xl:block">
          {startAberto ? (
            <StartMessagePreview botId={botId} form={start} midias={data.midias} planos={data.plans} botName={data.bot.name} />
          ) : draft ? (
            <PreviewBloco botName={data.bot.name} draft={draft} midia={midiaPreview} planos={planosPreview} plans={planosComDesconto} />
          ) : (
            <TelegramPreview botName={data.bot.name} texto="" vazio="Escolha uma etapa para ver a prévia." />
          )}
        </div>
      </div>
    </div>
  );
}

function TituloGrupo({ gatilho }: { gatilho: Gatilho }) {
  return (
    <div className="mt-3 mb-1.5 flex items-center gap-2 px-1 first:mt-1">
      <span className="text-2xs font-medium tracking-[0.08em] text-fg-4 uppercase">{GATILHO_INFO[gatilho].label}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function PreviewBloco({
  botName,
  draft,
  midia,
  planos,
  plans,
}: {
  botName: string;
  draft: Step;
  midia: { id?: string; tipo: string; nome: string } | null;
  planos: { nome: string; preco: string }[];
  plans: Plan[];
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-2xs font-medium tracking-[0.08em] text-fg-4 uppercase">Prévia no Telegram</span>
        <span className="text-2xs text-fg-4">{"{nome}"} → amor</span>
      </div>
      <TelegramPreview
        botName={botName}
        texto={draft.texto}
        midia={midia}
        audio={!!draft.audioUrl}
        botoes={draft.botoes
          .filter((b) => b.tipo !== "plano" || plans.find((p) => p.id === b.planId)?.isActive !== false)
          .map((b) => ({ texto: rotuloBotao(b, plans), tipo: b.tipo }))}
        spoiler={draft.spoiler}
        protegida={draft.protegerConteudo}
        apagarEm={draft.apagarAposSegundos}
        planos={planos}
        textoPlanos={draft.textoPlanos}
        desconto={descontoDaEtapa(draft)}
      />
    </div>
  );
}

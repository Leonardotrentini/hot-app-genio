"use client";

/**
 * Editor de Cadência — lê e grava a tabela flow_steps (a MESMA das ferramentas MCP).
 * Etapas novas e alterações feitas aqui ficam em rascunho até "Publicar fluxo".
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AbTesteEtapa } from "@/components/ab-teste-etapa";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { Button, Card, Input, Label, Select } from "@/components/ui";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";
import { confirmar } from "@/components/feedback";
import { FileDrop } from "@/components/file-drop";

const GATILHOS = ["start", "apos_start", "sem_compra", "apos_compra", "vencendo", "vencido"] as const;
type Gatilho = (typeof GATILHOS)[number];

const GATILHO_INFO: Record<Gatilho, { label: string; ajuda: string; base: string }> = {
  start: { label: "No /start", ajuda: "Atraso 0 sai na hora e substitui as boas-vindas.", base: "depois do /start" },
  apos_start: { label: "Depois do /start", ajuda: "Para todo mundo que deu /start.", base: "depois do /start" },
  sem_compra: { label: "Sem compra", ajuda: "Cancelada se a pessoa comprar antes.", base: "depois do /start" },
  apos_compra: { label: "Depois da compra", ajuda: "Conta a partir do pagamento.", base: "depois do pagamento" },
  vencendo: { label: "Acesso vencendo", ajuda: "Sai ANTES do fim do acesso.", base: "antes de vencer" },
  vencido: { label: "Acesso vencido", ajuda: "Cancelada se renovar.", base: "depois de vencer" },
};

type Botao =
  | { tipo: "mostrar_planos"; texto?: string }
  | { tipo: "url"; texto: string; url: string }
  | { tipo: "plano"; planId: string; texto?: string };

type Step = {
  id: string;
  gatilho: Gatilho;
  atrasoMinutos: number;
  texto: string;
  midiaId: string | null;
  botoes: Botao[];
  planos: string[];
  audioUrl: string | null;
  ordem: number;
  ativo: boolean;
  publicado: boolean;
  alterado: boolean;
  excluirAoPublicar: boolean;
  testeAB?: boolean;
};

type Plan = { id: string; name: string; priceCents: number; isActive: boolean };
/** Resultado da etapa nos últimos 30 dias (vem de /api/flow-insights). */
type StepStats = { leads: number; aguardando: number; pix: number; vendas: number; bloqueios: number };
type Midia = { id: string; pasta: string; nome: string; tipo: string; ordem: number };
type Data = {
  bot: { id: string; name: string; username: string | null; startMessage: string };
  steps: Step[];
  rascunhosPendentes: number;
  plans: Plan[];
  midias: Midia[];
};

const UNITS = [
  { v: "min", label: "minutos", f: 1 },
  { v: "h", label: "horas", f: 60 },
  { v: "d", label: "dias", f: 1440 },
] as const;
type Unit = (typeof UNITS)[number]["v"];

function splitDelay(min: number): { amount: number; unit: Unit } {
  if (min > 0 && min % 1440 === 0) return { amount: min / 1440, unit: "d" };
  if (min > 0 && min % 60 === 0) return { amount: min / 60, unit: "h" };
  return { amount: min, unit: "min" };
}

export function formatDelay(min: number, gatilho: Gatilho) {
  if (min === 0) return gatilho === "start" || gatilho === "apos_start" ? "na hora" : gatilho === "vencendo" ? "no vencimento" : "na hora";
  const { amount, unit } = splitDelay(min);
  const u = unit === "d" ? (amount === 1 ? "dia" : "dias") : unit === "h" ? "h" : "min";
  return `${amount} ${u} ${GATILHO_INFO[gatilho].base}`;
}

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const strip = (t: string) => t.replace(/<[^>]+>/g, "").trim();

export function FlowStepsEditor({ botId, onClose, onChanged }: { botId: string; onClose: () => void; onChanged?: () => void }) {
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
      setMsg({ ok: false, text: d.error || "Erro ao carregar o fluxo" });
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

  function select(step: Step | null) {
    setSelectedId(step?.id ?? null);
    setDraft(step ? { ...step, botoes: [...step.botoes], planos: [...step.planos] } : null);
    setDelay(splitDelay(step?.atrasoMinutos ?? 0));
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
  const pastas = useMemo(() => {
    const g: Record<string, Midia[]> = {};
    for (const m of data?.midias || []) (g[m.pasta] ??= []).push(m);
    return g;
  }, [data]);
  const hasImmediateStart = (data?.steps || []).some(
    (s) => s.gatilho === "start" && s.atrasoMinutos === 0 && s.ativo && s.publicado && !s.excluirAoPublicar,
  );

  async function call(url: string, init: RequestInit, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: d.error || "Erro" });
        return null;
      }
      setMsg({ ok: true, text: okText });
      return d;
    } finally {
      setBusy(false);
    }
  }

  async function addStep() {
    const gatilho: Gatilho = filter === "todos" ? "sem_compra" : filter;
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

  async function saveStep() {
    if (!draft) return;
    const factor = UNITS.find((u) => u.v === delay.unit)!.f;
    const body = {
      gatilho: draft.gatilho,
      atrasoMinutos: Math.max(0, Math.round(delay.amount * factor)),
      texto: draft.texto,
      midiaId: draft.midiaId,
      botoes: draft.botoes,
      planos: draft.planos,
      audioUrl: draft.audioUrl,
      ordem: draft.ordem,
      ativo: draft.ativo,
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
    setMsg({
      ok: true,
      text: `Fluxo publicado: ${d.publicadas} nova(s), ${d.alteradas} alterada(s), ${d.excluidas} excluída(s)${d.enviosCancelados ? ` · ${d.enviosCancelados} envio(s) cancelado(s)` : ""}.`,
    });
    const fresh = await load();
    select(fresh?.steps.find((x) => x.id === selectedId) || null);
    onChanged?.();
  }

  async function discard() {
    if (!(await confirmar({ titulo: "Descartar o rascunho?", descricao: "Etapas novas somem e alterações pendentes são desfeitas.", acao: "Descartar", perigo: true }))) return;
    const d = await call(`/api/bots/${botId}/flow-steps/discard`, { method: "POST" }, "Rascunho descartado");
    if (!d) return;
    const fresh = await load();
    select(fresh?.steps.find((x) => x.id === selectedId) || null);
    onChanged?.();
  }

  async function uploadAudio(file: File) {
    if (!draft) return;
    const mime = file.type || "audio/mpeg";
    if (!mime.startsWith("audio/")) {
      setMsg({ ok: false, text: "Áudio: use MP3, OGG, WAV ou M4A" });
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
      setMsg({ ok: true, text: "Áudio anexado — clique em Salvar etapa" });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Falha no upload" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <Card className="mt-8">
        <p className="text-sm text-fg-3">{msg?.text || "Carregando fluxo…"}</p>
      </Card>
    );
  }

  const pend = data.rascunhosPendentes;

  return (
    <div className="mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Cadência · {data.bot.name}</h2>
          <p className="text-sm text-fg-3">
            @{data.bot.username || "—"} · {data.steps.length} etapa(s) · mesmas etapas do Claude (MCP) ·{" "}
            {pend ? <span className="text-amber-300">{pend} alteração(ões) em rascunho até publicar</span> : "tudo publicado"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/fluxo-insights?botId=${encodeURIComponent(botId)}`}>
            <Button variant="secondary">Ver insights</Button>
          </Link>
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
          <Button variant="secondary" onClick={discard} disabled={busy || !pend}>
            Descartar rascunho
          </Button>
          <Button onClick={publish} disabled={busy || !pend}>
            {pend ? `Publicar fluxo (${pend})` : "Publicado"}
          </Button>
        </div>
      </div>

      {msg?.text ? <p className={`text-sm ${msg.ok ? "text-accent" : "text-red-300"}`}>{msg.text}</p> : null}

      {!hasImmediateStart ? (
        <p className="rounded-lg border border-line bg-white/5 px-3 py-2 text-xs text-fg-2">
          Sem etapa <b>No /start</b> com atraso 0, o bot responde o /start com a mensagem padrão: “{strip(data.bot.startMessage).slice(0, 120)}”.
        </p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <Card className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {(["todos", ...GATILHOS] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setFilter(g)}
                className={`rounded-full px-2.5 py-1 text-xs ${filter === g ? "bg-accent text-accent-fg" : "bg-white/10 text-fg-2 hover:bg-white/15"}`}
              >
                {g === "todos" ? `Todos (${data.steps.length})` : `${GATILHO_INFO[g].label} (${counts[g] || 0})`}
              </button>
            ))}
          </div>
          <Button variant="secondary" className="w-full" onClick={addStep} disabled={busy}>
            + Nova mensagem{filter !== "todos" ? ` · ${GATILHO_INFO[filter].label}` : ""}
          </Button>
          <div className="max-h-[70vh] space-y-1.5 overflow-y-auto pr-1">
            {visible.length === 0 ? <p className="text-sm text-fg-3">Nenhuma etapa aqui.</p> : null}
            {visible.map((s, i) => {
              const prev = visible[i - 1];
              const m = s.midiaId ? mediaById.get(s.midiaId) : null;
              return (
                <div key={s.id}>
                  {filter === "todos" && prev?.gatilho !== s.gatilho ? (
                    <div className="mb-1 mt-3 text-2xs font-semibold uppercase tracking-wide text-fg-3">
                      {GATILHO_INFO[s.gatilho].label}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => select(s)}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${
                      s.id === selectedId ? "border-accent/60 bg-accent/10" : "border-line bg-white/5 hover:bg-white/10"
                    } ${s.excluirAoPublicar ? "opacity-50 line-through" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-fg-3">
                      <span>{formatDelay(s.atrasoMinutos, s.gatilho)}</span>
                      <span className="flex gap-1">
                        {!s.publicado ? <span className="rounded bg-amber-400/20 px-1.5 text-amber-300">rascunho</span> : null}
                        {s.alterado ? <span className="rounded bg-amber-400/20 px-1.5 text-amber-300">alterada</span> : null}
                        {!s.ativo ? <span className="rounded bg-white/10 px-1.5">inativa</span> : null}
                        {s.testeAB ? <span className="rounded bg-sky-400/20 px-1.5 text-sky-200">A/B</span> : null}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-fg">{strip(s.texto) || "(sem texto)"}</div>
                    <div className="mt-0.5 text-2xs text-fg-3">
                      {[
                        m ? `${m.tipo === "video" ? "🎬" : "🖼"} ${m.pasta}/${m.nome}` : s.midiaId ? "🖼 mídia" : "",
                        s.audioUrl ? "🎵 áudio" : "",
                        s.planos.length ? `🛒 ${s.planos.length} plano(s)` : "",
                        s.botoes.length ? `${s.botoes.length} botão(ões)` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    {(() => {
                      const st = stats.get(s.id);
                      if (!st || !(st.leads || st.aguardando || st.pix || st.vendas)) return null;
                      return (
                        <div className="mt-1 flex flex-wrap gap-x-2 text-2xs text-fg-2" title="Últimos 30 dias">
                          <span>👥 {st.leads} receberam</span>
                          {st.aguardando ? <span>⏳ {st.aguardando} aguardando</span> : null}
                          {st.pix ? <span className="text-sky-300">PIX {st.pix}</span> : null}
                          {st.vendas ? <span className="text-accent">💰 {st.vendas}</span> : null}
                          {st.bloqueios ? <span className="text-red-300">🚫 {st.bloqueios}</span> : null}
                        </div>
                      );
                    })()}
                  </button>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="space-y-4">
          {!draft ? (
            <p className="text-sm text-fg-3">Escolha uma etapa à esquerda ou crie uma nova.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-white">
                  Etapa {draft.publicado ? "publicada" : "em rascunho"}
                  {draft.alterado ? " · com alteração pendente" : ""}
                </h3>
                <label className="flex items-center gap-2 text-xs text-fg-2">
                  <input type="checkbox" checked={draft.ativo} onChange={(e) => setDraft({ ...draft, ativo: e.target.checked })} />
                  Ativa
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-[1fr_120px_140px]">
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
                  <Label>&nbsp;</Label>
                  <Select value={delay.unit} onChange={(e) => setDelay({ ...delay, unit: e.target.value as Unit })}>
                    {UNITS.map((u) => (
                      <option key={u.v} value={u.v}>
                        {u.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <p className="-mt-2 text-xs text-fg-3">
                {GATILHO_INFO[draft.gatilho].ajuda} Resultado:{" "}
                {formatDelay(Math.round(delay.amount * UNITS.find((u) => u.v === delay.unit)!.f), draft.gatilho)}. O bot manda no
                máximo 1 etapa por minuto para cada pessoa.
              </p>

              <div>
                <Label>Mensagem (HTML do Telegram)</Label>
                <EmojiTextArea rows={5} value={draft.texto} onChange={(e) => setDraft({ ...draft, texto: e.target.value })} />
              </div>

              <div>
                <Label>Mídia da Biblioteca</Label>
                <Select value={draft.midiaId || ""} onChange={(e) => setDraft({ ...draft, midiaId: e.target.value || null })}>
                  <option value="">Sem mídia</option>
                  {draft.midiaId && !mediaById.has(draft.midiaId) ? <option value={draft.midiaId}>(mídia atual — não está pronta)</option> : null}
                  {Object.entries(pastas).map(([pasta, items]) => (
                    <optgroup key={pasta} label={`${pasta} (${items.length})`}>
                      {items.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.ordem}. {m.nome} {m.tipo === "video" ? "· vídeo" : "· foto"}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-fg-3">
                  {data.midias.length} mídia(s) prontas neste bot.{" "}
                  <a href="/library" target="_blank" className="text-accent hover:underline">
                    Enviar mais na Biblioteca ↗
                  </a>
                </p>
              </div>

              <div>
                <Label>Áudio depois da mensagem (opcional)</Label>
                {draft.audioUrl ? (
                  <div className="flex items-center gap-2">
                    <audio controls src={draft.audioUrl} className="h-8 flex-1" />
                    <Button variant="secondary" onClick={() => setDraft({ ...draft, audioUrl: null })}>
                      Remover
                    </Button>
                  </div>
                ) : (
                  <FileDrop
                    compact
                    label="Escolher áudio"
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

              <div>
                <Label>Produtos mostrados depois (planos)</Label>
                <div className="flex flex-wrap gap-2">
                  {data.plans.length === 0 ? <span className="text-xs text-fg-3">Nenhum plano neste bot.</span> : null}
                  {data.plans.map((p) => {
                    const on = draft.planos.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setDraft({ ...draft, planos: on ? draft.planos.filter((x) => x !== p.id) : [...draft.planos, p.id] })
                        }
                        className={`rounded-full px-2.5 py-1 text-xs ${on ? "bg-accent text-accent-fg" : "bg-white/10 text-fg-2"} ${p.isActive ? "" : "opacity-50"}`}
                      >
                        {p.name} · {brl(p.priceCents)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Botões</Label>
                  <button
                    type="button"
                    disabled={draft.botoes.length >= 8}
                    className="text-xs text-accent hover:underline disabled:opacity-40"
                    onClick={() => setDraft({ ...draft, botoes: [...draft.botoes, { tipo: "mostrar_planos", texto: "Ver planos" }] })}
                  >
                    + botão
                  </button>
                </div>
                {draft.botoes.map((b, i) => {
                  const set = (nb: Botao) => setDraft({ ...draft, botoes: draft.botoes.map((x, j) => (j === i ? nb : x)) });
                  return (
                    <div key={i} className="grid gap-2 sm:grid-cols-[150px_1fr_1fr_auto]">
                      <Select
                        value={b.tipo}
                        onChange={(e) => {
                          const t = e.target.value as Botao["tipo"];
                          const texto = b.texto || "";
                          set(
                            t === "url"
                              ? { tipo: "url", texto: texto || "Abrir", url: "" }
                              : t === "plano"
                                ? { tipo: "plano", planId: data.plans[0]?.id || "", texto }
                                : { tipo: "mostrar_planos", texto },
                          );
                        }}
                      >
                        <option value="mostrar_planos">Ver planos</option>
                        <option value="plano">Comprar plano</option>
                        <option value="url">Link</option>
                      </Select>
                      <Input placeholder="Texto do botão" value={b.texto || ""} onChange={(e) => set({ ...b, texto: e.target.value } as Botao)} />
                      {b.tipo === "url" ? (
                        <Input placeholder="https://…" value={b.url} onChange={(e) => set({ ...b, url: e.target.value })} />
                      ) : b.tipo === "plano" ? (
                        <Select value={b.planId} onChange={(e) => set({ ...b, planId: e.target.value })}>
                          {data.plans.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {brl(p.priceCents)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        className="px-2 text-sm text-red-300 hover:text-red-200"
                        onClick={() => setDraft({ ...draft, botoes: draft.botoes.filter((_, j) => j !== i) })}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
                <div>
                  <Label>Posição</Label>
                  <Input
                    type="number"
                    min={0}
                    value={draft.ordem}
                    onChange={(e) => setDraft({ ...draft, ordem: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </div>
                <p className="self-end pb-2 text-xs text-fg-3">Desempate entre etapas com o mesmo atraso (menor sai primeiro).</p>
              </div>

              <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-3">
                {draft.excluirAoPublicar ? (
                  <Button variant="secondary" onClick={() => removeStep(true)} disabled={busy}>
                    Desfazer exclusão
                  </Button>
                ) : (
                  <Button variant="danger" onClick={() => removeStep(false)} disabled={busy}>
                    Excluir etapa
                  </Button>
                )}
                <Button onClick={saveStep} disabled={busy}>
                  {busy ? "Salvando…" : "Salvar etapa"}
                </Button>
              </div>

              {draft.publicado && !draft.excluirAoPublicar ? (
                <AbTesteEtapa
                  key={draft.id}
                  botId={botId}
                  stepId={draft.id}
                  base={{ texto: draft.texto, midiaId: draft.midiaId, planos: draft.planos }}
                  midias={data.midias}
                  plans={data.plans}
                  onChanged={() => {
                    void load();
                    onChanged?.();
                  }}
                />
              ) : null}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

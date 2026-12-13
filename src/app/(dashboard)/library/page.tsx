"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { VAULT_LABEL, vaultBadgeClass, type VaultStatus } from "@/components/vault-section";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";
import { MediaAcervo } from "@/components/media-acervo";

type Bot = { id: string; name: string; username: string | null };
type Vault = { botId: string; status: VaultStatus; titulo?: string | null; erro?: string | null };
type Item = {
  id: string;
  pasta: string;
  nome: string;
  tipo: string;
  ordem: number;
  status: string;
  tamanhoMB?: number;
  tamanhoOriginalMB?: number;
  comprimido?: boolean;
  duracaoSeg?: number;
  progresso?: number;
  parte?: number;
  partes?: number;
  erro?: string;
};

function fmtDur(s?: number) {
  if (!s) return "";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

type Row = {
  key: string;
  file: File;
  state: "aguardando" | "recusado" | "enviando" | "enviado" | "erro";
  motivo?: string;
};

const MB = 1024 * 1024;
const LIMIT = 50 * MB;
const EXT = ["jpg", "jpeg", "png", "webp", "mp4", "mov", "m4v", "webm"];
const BATCH = 25;
const PARALLEL = 3;
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function localReject(f: File) {
  const ext = f.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (!ext || !EXT.includes(ext)) return "não é foto nem vídeo";
  if (f.size > LIMIT) return `${(f.size / MB).toFixed(1)} MB (máx. 50 MB)`;
  return undefined;
}

const STATUS_LABEL: Record<string, string> = {
  ready: "Pronto",
  pending: "Na fila",
  processing: "Enviando ao Telegram",
  uploading: "Subindo",
  compress: "Aguardando compressão",
  compressing: "Comprimindo",
  error: "Erro",
};

export default function LibraryPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [vaults, setVaults] = useState<Record<string, Vault>>({});
  const [botId, setBotId] = useState("");
  const [pasta, setPasta] = useState("videos");
  const [rows, setRows] = useState<Row[]>([]);
  const [sending, setSending] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [library, setLibrary] = useState<{ itens: Item[]; pastas: Record<string, Record<string, number>> } | null>(null);
  const [viewPasta, setViewPasta] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const processingRef = useRef(false);

  useEffect(() => {
    fetch("/api/bots")
      .then((r) => r.json())
      .then((b: Bot[]) => {
        setBots(b);
        setBotId((cur) => cur || b[0]?.id || "");
      })
      .catch(() => undefined);
    fetch("/api/vaults")
      .then((r) => (r.ok ? r.json() : []))
      .then((v: Vault[]) => setVaults(Object.fromEntries(v.map((x) => [x.botId, x]))))
      .catch(() => undefined);
  }, []);

  async function loadLibrary(id = botId) {
    if (!id) return;
    const d = await fetch(`/api/media?botId=${encodeURIComponent(id)}`).then((r) => r.json());
    setLibrary(d);
    return d as { itens: Item[]; pastas: Record<string, Record<string, number>> };
  }

  useEffect(() => {
    if (!botId) return;
    let alive = true;
    fetch(`/api/media?botId=${encodeURIComponent(botId)}`)
      .then((r) => r.json())
      .then((d) => alive && setLibrary(d))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [botId]);

  // enquanto houver vídeo comprimindo (worker), atualiza sozinho a cada 10 s
  const compressing = library?.itens.some((i) => i.status === "compress" || i.status === "compressing") ?? false;
  useEffect(() => {
    if (!botId || !compressing) return;
    let alive = true;
    const t = setInterval(() => {
      fetch(`/api/media?botId=${encodeURIComponent(botId)}`)
        .then((r) => r.json())
        .then((d) => alive && setLibrary(d))
        .catch(() => undefined);
    }, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [botId, compressing]);

  const [libMsg, setLibMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [libBusy, setLibBusy] = useState(false);

  async function retry(body: { ids?: string[]; pasta?: string }) {
    setLibBusy(true);
    setLibMsg(null);
    try {
      const res = await fetch("/api/media/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botId, ...body }),
      });
      const d = await res.json();
      if (!res.ok) return setLibMsg({ ok: false, text: d.error || "Falha ao reprocessar" });
      const partes = [`${d.reenfileirados} de volta na fila`];
      if (d.paraComprimir) partes.push(`${d.paraComprimir} vão ser comprimidos`);
      if (d.duplicadosRemovidos) partes.push(`${d.duplicadosRemovidos} cópias repetidas removidas`);
      if (d.ignorados?.length) partes.push(`${d.ignorados.length} não dá para tentar de novo (${d.ignorados[0].motivo})`);
      setLibMsg({ ok: true, text: partes.join(" · ") });
      await loadLibrary();
      if (d.reenfileirados) void runQueue();
    } finally {
      setLibBusy(false);
    }
  }

  async function remove(body: { ids?: string[]; pasta?: string; soErros?: boolean }, descricao: string) {
    if (!window.confirm(`Excluir ${descricao}? A mídia sai da biblioteca (a cópia no canal-cofre continua lá).`)) return;
    setLibBusy(true);
    setLibMsg(null);
    try {
      const res = await fetch("/api/media", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botId, ...body }),
      });
      const d = await res.json();
      if (!res.ok) return setLibMsg({ ok: false, text: d.error || "Falha ao excluir" });
      const emUso = (d.emUso || []) as { nome: string; onde: string[] }[];
      setLibMsg({
        ok: !emUso.length,
        text:
          `${d.excluidos} excluído(s).` +
          (emUso.length ? ` Não excluí ${emUso.length} em uso: ` + emUso.slice(0, 3).map((u) => `${u.nome} → ${u.onde.join(", ")}`).join("; ") : "") +
          (d.emProcessamento?.length ? ` ${d.emProcessamento.length} estão sendo processados agora.` : ""),
      });
      await loadLibrary();
    } finally {
      setLibBusy(false);
    }
  }

  const vault = vaults[botId];
  const vaultOk = vault && (vault.status === "ok" || vault.status === "nao_verificado");
  const bot = bots.find((b) => b.id === botId);

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list).filter((f) => !f.name.startsWith("."));
    setRows((prev) => {
      const seen = new Set(prev.map((r) => r.key));
      const next = [...prev];
      for (const f of files) {
        const key = `${f.webkitRelativePath || f.name}:${f.size}`;
        if (seen.has(key)) continue;
        const motivo = localReject(f);
        next.push({ key, file: f, state: motivo ? "recusado" : "aguardando", motivo });
      }
      return next.sort((a, b) => collator.compare(a.file.name, b.file.name));
    });
  }

  const counts = useMemo(() => {
    const c = { aguardando: 0, recusado: 0, enviando: 0, enviado: 0, erro: 0 };
    for (const r of rows) c[r.state] += 1;
    return c;
  }, [rows]);

  const setRow = (key: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function send() {
    const todo = rows.filter((r) => r.state === "aguardando" || r.state === "erro");
    if (!todo.length || !botId) return;
    setSending(true);
    setMsg(null);
    const supabase = createSupabaseBrowser();
    let jobId: string | undefined;
    let enviados = 0;
    try {
      for (let i = 0; i < todo.length; i += BATCH) {
        const batch = todo.slice(i, i + BATCH);
        const res = await fetch("/api/media/uploads", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            botId,
            pasta,
            jobId,
            files: batch.map((r) => ({ name: r.file.name, size: r.file.size, mime: r.file.type || undefined })),
          }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Falha ao preparar o envio");
        jobId = d.jobId;
        for (const rec of d.recusados || []) {
          const row = batch.find((r) => r.file.name === rec.nome);
          if (row) setRow(row.key, { state: "recusado", motivo: rec.motivo });
        }

        const pairs: { row: Row; item: { id: string; nome: string; path: string; token: string } }[] = [];
        const used = new Set<string>();
        for (const item of d.itens as { id: string; nome: string; path: string; token: string }[]) {
          const row = batch.find((r) => r.file.name === item.nome && !used.has(r.key));
          if (!row) continue;
          used.add(row.key);
          pairs.push({ row, item });
        }

        const ok: string[] = [];
        const falhou: { id: string; erro: string }[] = [];
        let cursor = 0;
        async function worker() {
          while (cursor < pairs.length) {
            const { row, item } = pairs[cursor++];
            setRow(row.key, { state: "enviando", motivo: undefined });
            const { error } = await supabase.storage
              .from(d.bucket)
              .uploadToSignedUrl(item.path, item.token, row.file, { contentType: row.file.type || undefined, upsert: false });
            if (error) {
              falhou.push({ id: item.id, erro: error.message });
              setRow(row.key, { state: "erro", motivo: error.message });
            } else {
              ok.push(item.id);
              enviados += 1;
              setRow(row.key, { state: "enviado" });
            }
          }
        }
        await Promise.all(Array.from({ length: PARALLEL }, worker));
        await fetch("/api/media/uploads/finish", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ botId, jobId, ok, falhou }),
        });
      }
      setMsg({ ok: true, text: `${enviados} arquivo(s) enviados. Agora estão indo para o cofre do Telegram…` });
      await loadLibrary();
      void runQueue();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Falha no envio" });
    } finally {
      setSending(false);
    }
  }

  /** Processa a fila em rodadas enquanto houver itens pendentes (e a página estiver aberta). */
  async function runQueue() {
    if (processingRef.current) return;
    processingRef.current = true;
    setProcessing(true);
    try {
      for (let round = 0; round < 60; round++) {
        await fetch("/api/media/process", { method: "POST" }).catch(() => undefined);
        const d = await loadLibrary();
        const pend = d?.itens.filter((i) => ["pending", "processing"].includes(i.status)).length ?? 0;
        if (!pend) break;
      }
    } finally {
      processingRef.current = false;
      setProcessing(false);
    }
  }

  const folders = Object.entries(library?.pastas || {}).sort(([a], [b]) => collator.compare(a, b));
  const pendingTotal = library?.itens.filter((i) => ["pending", "processing"].includes(i.status)).length ?? 0;
  const shown = (library?.itens || []).filter((i) => viewPasta !== null && i.pasta === viewPasta);
  const shownErrors = shown.filter((i) => i.status === "error").length;
  // o acervo recarrega quando a fila deste bot anda (itens novos ou prontos)
  const acervoVersao = library ? library.itens.length * 10000 + library.itens.filter((i) => i.status === "ready").length : 0;

  return (
    <div>
      <PageHeader title="Biblioteca" subtitle="Envie fotos e vídeos em massa para o cofre do bot e use nos posts e fluxos" />

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
        <Card>
          <h2 className="mb-4 text-[15px] font-medium tracking-[-0.01em] text-white">Enviar do computador</h2>
          <div className="space-y-3">
            <div>
              <Label>Bot</Label>
              <Select value={botId} onChange={(e) => { setBotId(e.target.value); setViewPasta(null); }}>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} {b.username ? `(@${b.username})` : ""}
                  </option>
                ))}
              </Select>
              {vault ? (
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <span className={`rounded-full px-2 py-0.5 ${vaultBadgeClass(vault.status)}`}>{VAULT_LABEL[vault.status]}</span>
                  {vault.titulo ? <span className="text-white/50">{vault.titulo}</span> : null}
                </div>
              ) : null}
              {vault && !vaultOk ? (
                <p className="mt-2 text-sm text-red-300">
                  Este bot precisa de um canal-cofre funcionando antes de receber mídias.{" "}
                  <Link href="/bots" className="underline">Configurar em Bots → Cofre</Link>
                </p>
              ) : null}
            </div>

            <div>
              <Label>Pasta</Label>
              <Input value={pasta} onChange={(e) => setPasta(e.target.value)} placeholder="ex.: videos, previas, vip" />
              <p className="mt-1 text-xs text-white/40">
                A ordem segue o nome dos arquivos (1, 2, 10…) e continua depois do que já existe nessa pasta.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                addFiles(e.dataTransfer.files);
              }}
              className={`rounded-xl border-2 border-dashed px-4 py-8 text-center text-sm ${
                drag ? "border-accent bg-accent/5 text-white" : "border-white/15 text-white/60"
              }`}
            >
              <p>Arraste os vídeos e fotos aqui</p>
              <p className="mt-1 text-xs text-white/40">MP4, MOV, M4V, WEBM, JPG, PNG, WEBP · até 50 MB cada</p>
              <div className="mt-3 flex justify-center gap-2">
                <Button variant="secondary" type="button" onClick={() => fileInput.current?.click()}>
                  Escolher arquivos
                </Button>
                <Button variant="secondary" type="button" onClick={() => folderInput.current?.click()}>
                  Escolher pasta
                </Button>
              </div>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept="video/*,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={folderInput}
                type="file"
                multiple
                className="hidden"
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>

            {rows.length ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/60">
                  <span>
                    {rows.length} arquivo(s) · {counts.aguardando} para enviar · {counts.enviado} enviados
                    {counts.recusado ? ` · ${counts.recusado} recusados` : ""}
                    {counts.erro ? ` · ${counts.erro} com erro` : ""}
                  </span>
                  {!sending ? (
                    <button type="button" className="hover:text-white hover:underline" onClick={() => setRows([])}>
                      Limpar lista
                    </button>
                  ) : null}
                </div>
                <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
                  {rows.map((r) => (
                    <div key={r.key} className="flex items-center justify-between gap-3 text-xs">
                      <span className="truncate text-white/80" title={r.file.name}>{r.file.name}</span>
                      <span
                        className={`shrink-0 ${
                          r.state === "enviado"
                            ? "text-accent"
                            : r.state === "recusado" || r.state === "erro"
                              ? "text-red-300"
                              : r.state === "enviando"
                                ? "text-yellow-300"
                                : "text-white/40"
                        }`}
                        title={r.motivo}
                      >
                        {(r.file.size / MB).toFixed(1)} MB ·{" "}
                        {r.state === "aguardando"
                          ? "aguardando"
                          : r.state === "enviando"
                            ? "enviando…"
                            : r.state === "enviado"
                              ? "enviado ✓"
                              : r.motivo || r.state}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {msg ? <p className={`text-sm ${msg.ok ? "text-accent" : "text-red-300"}`}>{msg.text}</p> : null}

            <Button
              onClick={() => void send()}
              disabled={sending || !vaultOk || !pasta.trim() || !(counts.aguardando + counts.erro)}
            >
              {sending ? "Enviando..." : `Enviar ${counts.aguardando + counts.erro} arquivo(s) para ${bot ? bot.name : "o bot"}`}
            </Button>
          </div>
        </Card>

        <LinkImport
          botId={botId}
          botName={bot?.name || "o bot"}
          pasta={pasta}
          vaultOk={Boolean(vaultOk)}
          onImported={() => {
            void loadLibrary();
            void runQueue();
          }}
        />
        </div>

        <Card>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Biblioteca do bot</h2>
            {pendingTotal ? (
              <Button variant="secondary" onClick={() => void runQueue()} disabled={processing}>
                {processing ? `Mandando ao Telegram… (${pendingTotal})` : `Processar fila (${pendingTotal})`}
              </Button>
            ) : null}
          </div>
          {!folders.length ? (
            <p className="text-sm text-white/50">Nenhuma mídia ainda.</p>
          ) : (
            <div className="space-y-2">
              {folders.map(([nome, st]) => {
                const total = Object.values(st).reduce((a, b) => a + b, 0);
                return (
                  <button
                    key={nome}
                    type="button"
                    onClick={() => setViewPasta(viewPasta === nome ? null : nome)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm ${
                      viewPasta === nome ? "border-accent/50" : "border-line hover:border-white/30"
                    }`}
                  >
                    <span className="text-white">{nome || "(sem pasta)"}</span>
                    <span className="text-xs text-white/50">
                      {total} · <span className="text-accent">{st.ready || 0} prontos</span>
                      {(st.pending || 0) + (st.processing || 0) + (st.uploading || 0)
                        ? ` · ${(st.pending || 0) + (st.processing || 0) + (st.uploading || 0)} na fila`
                        : ""}
                      {(st.compress || 0) + (st.compressing || 0) ? (
                        <span className="text-sky-300"> · {(st.compress || 0) + (st.compressing || 0)} comprimindo</span>
                      ) : null}
                      {st.error ? <span className="text-red-300"> · {st.error} erro</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {libMsg ? <p className={`mt-3 text-sm ${libMsg.ok ? "text-accent" : "text-amber-300"}`}>{libMsg.text}</p> : null}

          {viewPasta !== null ? (
            <div className="mt-4">
              {shownErrors ? (
                <div className="mb-2 flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={libBusy} onClick={() => void retry({ pasta: viewPasta })}>
                    Tentar todos os erros ({shownErrors})
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={libBusy}
                    onClick={() => void remove({ pasta: viewPasta, soErros: true }, `os ${shownErrors} itens com erro da pasta "${viewPasta || "(sem pasta)"}"`)}
                  >
                    Excluir todos com erro
                  </Button>
                </div>
              ) : null}
              <div className="max-h-96 space-y-1 overflow-y-auto">
                {shown.map((i) => (
                  <div key={i.id} className="border-b border-white/5 py-1 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate text-white/80">
                        <span className="text-white/40">#{i.ordem}</span> {i.nome}
                        {i.parte && i.partes ? <span className="text-white/40"> · parte {i.parte}/{i.partes}</span> : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span
                          className={
                            i.status === "ready"
                              ? "text-accent"
                              : i.status === "error"
                                ? "text-red-300"
                                : i.status.startsWith("compress")
                                  ? "text-sky-300"
                                  : "text-yellow-300"
                          }
                        >
                          {i.tipo === "video" ? "vídeo" : i.tipo === "photo" ? "foto" : "arquivo"} · {STATUS_LABEL[i.status] || i.status}
                          {i.status === "compressing" && i.progresso != null ? ` ${i.progresso}%` : ""}
                        </span>
                        {i.status === "error" ? (
                          <button type="button" disabled={libBusy} onClick={() => void retry({ ids: [i.id] })} className="text-white/60 underline hover:text-white">
                            tentar de novo
                          </button>
                        ) : null}
                        {!["processing", "compressing"].includes(i.status) ? (
                          <button
                            type="button"
                            disabled={libBusy}
                            onClick={() => void remove({ ids: [i.id] }, `"${i.nome}"`)}
                            className="text-white/40 hover:text-red-300"
                            title="Excluir"
                          >
                            ✕
                          </button>
                        ) : null}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-white/40">
                      {i.tamanhoMB != null ? (
                        i.comprimido && i.tamanhoOriginalMB ? (
                          <span>
                            comprimido {i.tamanhoOriginalMB} MB → <span className="text-white/70">{i.tamanhoMB} MB</span>
                          </span>
                        ) : (
                          <span>{i.tamanhoMB} MB</span>
                        )
                      ) : null}
                      {i.duracaoSeg ? <span> · {fmtDur(i.duracaoSeg)}</span> : null}
                      {i.status === "error" && i.erro ? <span className="text-red-300/80"> · {i.erro}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <p className="mt-4 text-xs text-white/40">
            Use as mídias prontas pelo Claude (agendar_lote_pasta, agendar_post_canal com midiaId, criar_etapa_fluxo).
          </p>
        </Card>
      </div>

      <MediaAcervo versao={acervoVersao} />
    </div>
  );
}

type Preview = {
  origem: "gdrive" | "dropbox";
  total: number;
  videos: number;
  fotos: number;
  tamanhoMB: number;
  jaImportados: number;
  novos?: number;
  tentarDeNovo?: number;
  vaoComprimir?: number;
  exemplosComprimir?: string[];
  acimaDoLimite: number;
  exemplosAcimaDoLimite?: string[];
  ignoradosNaoMidia: number;
  exemplosIgnorados?: string[];
  porPasta: Record<string, number>;
  exemplos: string[];
};

/** Importar uma pasta do Google Drive ou Dropbox: escaneia (prévia) e depois baixa tudo para o cofre. */
function LinkImport({
  botId,
  botName,
  pasta,
  vaultOk,
  onImported,
}: {
  botId: string;
  botName: string;
  pasta: string;
  vaultOk: boolean;
  onImported: () => void;
}) {
  const [url, setUrl] = useState("");
  const [subpasta, setSubpasta] = useState("");
  const [busy, setBusy] = useState<"scan" | "import" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [configured, setConfigured] = useState<{ drive: boolean; dropbox: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/media/import")
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (alive) setConfigured(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const isDrive = /drive\.google\.com|docs\.google\.com/i.test(url);
  const isDropbox = /dropbox\.com/i.test(url);
  const missingKey = configured && ((isDrive && !configured.drive) || (isDropbox && !configured.dropbox));

  async function call(dryRun: boolean) {
    setBusy(dryRun ? "scan" : "import");
    setMsg(null);
    try {
      const res = await fetch("/api/media/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ botId, url: url.trim(), pasta: pasta.trim() || null, subpasta: subpasta.trim() || null, dryRun }),
      });
      const d = await res.json();
      if (!res.ok) {
        setMsg({ ok: false, text: d.error || "Falha ao ler o link" });
        if (dryRun) setPreview(null);
        return;
      }
      if (dryRun) {
        setPreview(d);
        if (!d.total) setMsg({ ok: false, text: d.jaImportados ? "Tudo desse link já está pronto na biblioteca deste bot." : "Nada para importar nesse link." });
        return;
      }
      setPreview(null);
      setMsg({
        ok: true,
        text: `${d.total} arquivo(s) na fila para ${botName}. Agora estão sendo baixados e enviados ao cofre — pode acompanhar ao lado.`,
      });
      onImported();
    } catch {
      setMsg({ ok: false, text: "Falha de conexão" });
    } finally {
      setBusy(null);
    }
  }

  const fila = preview ? preview.total - preview.acimaDoLimite : 0;

  return (
    <Card>
      <h2 className="mb-1 text-[15px] font-medium tracking-[-0.01em] text-white">Importar do Google Drive / Dropbox</h2>
      <p className="mb-4 text-xs text-white/40">
        Cole o link de uma pasta compartilhada (“qualquer pessoa com o link”, com “Leitores podem baixar” marcado). O painel escaneia,
        mostra o que achou e baixa tudo para o cofre de <b className="text-white/60">{botName}</b>. Subpastas viram pastas na biblioteca;
        o que estiver solto entra em “{pasta.trim() || "videos"}”. Vídeos acima de 49 MB são comprimidos (ou divididos em partes).
      </p>
      <div className="space-y-3">
        <div>
          <Label>Link da pasta</Label>
          <Input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setPreview(null);
            }}
            placeholder="https://drive.google.com/drive/folders/…"
          />
        </div>
        <div>
          <Label>Só uma subpasta (opcional)</Label>
          <Input
            value={subpasta}
            onChange={(e) => {
              setSubpasta(e.target.value);
              setPreview(null);
            }}
            placeholder='ex.: vip ou vip/extras'
          />
        </div>

        {missingKey ? (
          <p className="text-sm text-amber-300">
            {isDrive
              ? "O servidor ainda não tem a chave do Google (GOOGLE_DRIVE_API_KEY na Vercel). Sem ela não dá para ler a pasta do Drive."
              : "O servidor ainda não tem o token do Dropbox (DROPBOX_ACCESS_TOKEN na Vercel). Sem ele não dá para ler a pasta do Dropbox."}
          </p>
        ) : null}

        {preview ? (
          <div className="rounded-lg border border-line bg-white/5 p-3 text-sm text-white/80">
            <div className="font-medium text-white">
              Achei {preview.videos} vídeo(s) e {preview.fotos} foto(s) · ~{preview.tamanhoMB} MB
            </div>
            <ul className="mt-1 space-y-0.5 text-xs text-white/60">
              {Object.entries(preview.porPasta).map(([p, n]) => (
                <li key={p}>
                  pasta <b className="text-white/80">{p}</b>: {n}
                </li>
              ))}
              <li>
                {preview.novos ?? preview.total} novo(s) · {preview.jaImportados} já na biblioteca
                {preview.tentarDeNovo ? ` · ${preview.tentarDeNovo} vão tentar de novo (tinham erro)` : ""}
              </li>
              {preview.vaoComprimir ? (
                <li className="text-sky-300">
                  {preview.vaoComprimir} vídeo(s) acima de 49 MB serão comprimidos automaticamente
                  {preview.exemplosComprimir?.length ? ` (${preview.exemplosComprimir.join(", ")})` : ""}
                </li>
              ) : null}
              {preview.acimaDoLimite ? (
                <li className="text-amber-300">
                  {preview.acimaDoLimite} passam de 50 MB e não são vídeo — serão pulados
                  {preview.exemplosAcimaDoLimite?.length ? ` (${preview.exemplosAcimaDoLimite.join(", ")})` : ""}
                </li>
              ) : null}
              {preview.ignoradosNaoMidia ? (
                <li>
                  {preview.ignoradosNaoMidia} ignorados por não serem foto/vídeo
                  {preview.exemplosIgnorados?.length ? ` (${preview.exemplosIgnorados.slice(0, 4).join(", ")})` : ""}
                </li>
              ) : null}
            </ul>
            {preview.exemplos.length ? (
              <p className="mt-2 truncate text-[11px] text-white/40">Ex.: {preview.exemplos.join(" · ")}</p>
            ) : null}
          </div>
        ) : null}

        {msg ? <p className={`text-sm ${msg.ok ? "text-accent" : "text-red-300"}`}>{msg.text}</p> : null}

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => void call(true)}
            disabled={!url.trim() || !botId || !vaultOk || Boolean(busy) || Boolean(missingKey)}
          >
            {busy === "scan" ? "Escaneando…" : "Escanear pasta"}
          </Button>
          {preview && fila > 0 ? (
            <Button onClick={() => void call(false)} disabled={Boolean(busy)}>
              {busy === "import" ? "Importando…" : `Importar ${fila} arquivo(s)`}
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

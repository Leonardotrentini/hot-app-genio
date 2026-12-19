"use client";

/**
 * Acervo: mídias de todos os bots da modelo selecionada, com bot/cofre, onde cada uma é usada
 * (fluxo, /start, posts) e ações em lote (copiar para outro bot, tentar de novo, excluir).
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Input, Label, Select } from "@/components/ui";
import { VAULT_LABEL, vaultBadgeClass, type VaultStatus } from "@/components/vault-section";
import { confirmar } from "@/components/feedback";

type Uso = {
  fluxo: { stepId: string; gatilho: string; atrasoMinutos: number; atrasoSegundos?: number; ativa: boolean }[];
  start: boolean;
  postsEnviados: number;
  postsAgendados: number;
  canais: string[];
  ultimoPost: string | null;
};
type Item = {
  id: string;
  botId: string;
  pasta: string;
  nome: string;
  tipo: string;
  ordem: number;
  status: string;
  erro?: string;
  tamanhoMB?: number;
  duracaoSeg?: number;
  parte?: number;
  partes?: number;
  origem: string;
  criadoEm: string;
  uso: Uso;
};
type BotInfo = { id: string; nome: string; modelo: string | null; cofre: { status: VaultStatus; titulo: string | null } };
type Resp = {
  resumo: { total: number; prontas: number; comErro: number; nuncaUsadas: number; tamanhoMB: number };
  filtrados: number;
  bots: BotInfo[];
  pastas: string[];
  itens: Item[];
};

const GATILHO: Record<string, string> = {
  start: "/start",
  apos_start: "após /start",
  sem_compra: "sem compra",
  apos_compra: "após compra",
  vencendo: "vencendo",
  vencido: "vencido",
};
const STATUS: Record<string, string> = {
  ready: "pronta",
  pending: "na fila",
  processing: "enviando",
  uploading: "subindo",
  compress: "aguardando compressão",
  compressing: "comprimindo",
  error: "erro",
};
const PAGINA = 100;
const dataBR = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const diasDesde = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86400_000);

function UsoChips({ u }: { u: Uso }) {
  const chips: { txt: string; cls: string; dica?: string }[] = [];
  if (u.start) chips.push({ txt: "/start", cls: "bg-accent/15 text-accent" });
  if (u.fluxo.length) {
    const ativas = u.fluxo.filter((f) => f.ativa).length;
    chips.push({
      txt: `fluxo ×${u.fluxo.length}`,
      cls: ativas ? "bg-accent/15 text-accent" : "bg-white/10 text-fg-2",
      dica: u.fluxo.map((f) => `${GATILHO[f.gatilho] || f.gatilho} · ${f.atrasoMinutos} min${f.atrasoSegundos ? ` ${f.atrasoSegundos} s` : ""}${f.ativa ? "" : " (inativa)"}`).join("\n"),
    });
  }
  if (u.postsEnviados) {
    const d = u.ultimoPost ? diasDesde(u.ultimoPost) : null;
    chips.push({
      txt: `posts ×${u.postsEnviados}${u.ultimoPost ? ` · ${dataBR(u.ultimoPost)}` : ""}`,
      cls: d != null && d < 7 ? "bg-amber-400/15 text-amber-300" : "bg-sky-400/15 text-sky-300",
      dica: `Canais: ${u.canais.join(", ")}${d != null ? `\nÚltimo envio há ${d} dia(s)` : ""}`,
    });
  }
  if (u.postsAgendados) chips.push({ txt: `agendada ×${u.postsAgendados}`, cls: "bg-white/10 text-fg-2" });
  if (!chips.length) return <span className="text-2xs text-fg-4">nunca usada</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map((c) => (
        <span key={c.txt} title={c.dica} className={`rounded px-1.5 py-0.5 text-2xs ${c.cls}`}>
          {c.txt}
        </span>
      ))}
    </div>
  );
}

export function MediaAcervo({ versao = 0 }: { versao?: number }) {
  const [filtros, setFiltros] = useState({ botId: "", pasta: "", tipo: "", status: "", uso: "todas", dias: "30", q: "" });
  const [busca, setBusca] = useState("");
  const [limite, setLimite] = useState(PAGINA);
  const [data, setData] = useState<Resp | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [destino, setDestino] = useState("");
  const [pastaDestino, setPastaDestino] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // busca com atraso para não consultar a cada tecla
  useEffect(() => {
    const t = setTimeout(() => setFiltros((f) => (f.q === busca ? f : { ...f, q: busca })), 350);
    return () => clearTimeout(t);
  }, [busca]);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filtros)) if (v && !(k === "uso" && v === "todas") && !(k === "dias" && filtros.uso !== "sem_uso_recente")) q.set(k, v);
    q.set("limite", String(limite));
    return q.toString();
  }, [filtros, limite]);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/media/acervo?${query}`)
      .then((r) => r.json())
      .then((d) => vivo && !d.error && setData(d))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [query, recarregar, versao]);

  const set = (k: keyof typeof filtros, v: string) => {
    setFiltros((f) => ({ ...f, [k]: v }));
    setLimite(PAGINA);
    setSel(new Set());
  };
  const botPorId = useMemo(() => new Map((data?.bots || []).map((b) => [b.id, b])), [data]);
  const itens = data?.itens || [];
  const todosMarcados = itens.length > 0 && itens.every((i) => sel.has(i.id));
  const selecionados = itens.filter((i) => sel.has(i.id));

  function toggle(id: string) {
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  /** Ações por bot (retry/excluir são por bot no servidor). */
  async function porBot(path: string, method: string, descr: string) {
    const grupos = new Map<string, string[]>();
    for (const i of selecionados) grupos.set(i.botId, [...(grupos.get(i.botId) || []), i.id]);
    const res = await Promise.all(
      [...grupos].map(([botId, ids]) =>
        fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ botId, ids }) }).then((r) => r.json()),
      ),
    );
    return { res, descr };
  }

  async function excluir() {
    if (!(await confirmar({ titulo: `Excluir ${selecionados.length} mídia(s)?`, descricao: "Mídias em uso em fluxo, /start ou post agendado não são excluídas.", acao: "Excluir", perigo: true }))) return;
    setBusy(true);
    try {
      const { res } = await porBot("/api/media", "DELETE", "excluir");
      const excl = res.reduce((a, r) => a + (r.excluidos || 0), 0);
      const emUso = res.flatMap((r) => (r.emUso || []) as { nome: string; onde: string[] }[]);
      setMsg({
        ok: !emUso.length,
        text: `${excl} excluída(s).${emUso.length ? ` ${emUso.length} em uso não foram excluídas: ${emUso.slice(0, 3).map((u) => `${u.nome} → ${u.onde.join(", ")}`).join("; ")}` : ""}`,
      });
      setSel(new Set());
      setRecarregar((x) => x + 1);
    } finally {
      setBusy(false);
    }
  }

  async function tentarDeNovo() {
    setBusy(true);
    try {
      const { res } = await porBot("/api/media/retry", "POST", "retry");
      const n = res.reduce((a, r) => a + (r.reenfileirados || 0), 0);
      const ign = res.flatMap((r) => r.ignorados || []);
      setMsg({ ok: true, text: `${n} de volta na fila.${ign.length ? ` ${ign.length} não dá para tentar de novo (${ign[0].motivo}).` : ""}` });
      setRecarregar((x) => x + 1);
    } finally {
      setBusy(false);
    }
  }

  async function copiar() {
    if (!destino) return;
    setBusy(true);
    try {
      const r = await fetch("/api/media/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selecionados.map((i) => i.id), destinoBotId: destino, pasta: pastaDestino || null }),
      });
      const d = await r.json();
      if (!r.ok) return setMsg({ ok: false, text: d.error || "Falha ao copiar" });
      const partes = [`${d.copiadas} indo para o cofre de ${botPorId.get(destino)?.nome || "destino"}`];
      if (d.paraComprimir) partes.push(`${d.paraComprimir} vão ser comprimidas`);
      if (d.jaNoDestino) partes.push(`${d.jaNoDestino} já estavam lá`);
      if (d.ignoradas?.length) partes.push(`${d.ignoradas.length} ignoradas (${d.ignoradas[0].motivo})`);
      setMsg({ ok: true, text: partes.join(" · ") + ". Acompanhe na fila do bot destino." });
      setSel(new Set());
      setRecarregar((x) => x + 1);
    } finally {
      setBusy(false);
    }
  }

  const r = data?.resumo;
  return (
    <Card className="mt-6">
      <div className="mb-1 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-medium tracking-[-0.01em] text-white">Acervo</h2>
          <p className="text-xs text-fg-3">
            Mídias de todos os bots da modelo selecionada no menu: em qual bot/cofre estão e onde já foram usadas — para não repetir sempre as mesmas.
          </p>
        </div>
        {r ? (
          <div className="text-xs text-fg-2">
            {r.total} mídias · <span className="text-accent">{r.prontas} prontas</span> ·{" "}
            <button type="button" className="underline hover:text-white" onClick={() => {
                setFiltros((f) => ({ ...f, uso: "nunca", status: "ready" }));
                setLimite(PAGINA);
                setSel(new Set());
              }}>
              {r.nuncaUsadas} prontas nunca usadas
            </button>
            {r.comErro ? <span className="text-red-300"> · {r.comErro} com erro</span> : null} · {r.tamanhoMB} MB
          </div>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
        <div>
          <Label>Bot</Label>
          <Select value={filtros.botId} onChange={(e) => set("botId", e.target.value)} aria-label="Bot">
            <option value="">Todos</option>
            {(data?.bots || []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.nome}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Pasta</Label>
          <Select value={filtros.pasta} onChange={(e) => set("pasta", e.target.value)} aria-label="Pasta">
            <option value="">Todas</option>
            {(data?.pastas || []).map((p) => (
              <option key={p} value={p}>
                {p || "(sem pasta)"}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Tipo</Label>
          <Select value={filtros.tipo} onChange={(e) => set("tipo", e.target.value)} aria-label="Tipo">
            <option value="">Todos</option>
            <option value="video">Vídeos</option>
            <option value="photo">Fotos</option>
            <option value="document">Arquivos</option>
          </Select>
        </div>
        <div>
          <Label>Status</Label>
          <Select value={filtros.status} onChange={(e) => set("status", e.target.value)} aria-label="Status">
            <option value="">Todos</option>
            <option value="ready">Prontas</option>
            <option value="ativo">Na fila / comprimindo</option>
            <option value="error">Com erro</option>
          </Select>
        </div>
        <div>
          <Label>Uso</Label>
          <Select value={filtros.uso} onChange={(e) => set("uso", e.target.value)} aria-label="Uso">
            <option value="todas">Todas</option>
            <option value="nunca">Nunca usadas</option>
            <option value="sem_uso_recente">Sem uso recente</option>
            <option value="fluxo">No fluxo / /start</option>
            <option value="posts">Já postadas</option>
          </Select>
        </div>
        {filtros.uso === "sem_uso_recente" ? (
          <div>
            <Label>Sem post há</Label>
            <Select value={filtros.dias} onChange={(e) => set("dias", e.target.value)} aria-label="Dias sem uso">
              <option value="7">7 dias</option>
              <option value="15">15 dias</option>
              <option value="30">30 dias</option>
              <option value="60">60 dias</option>
            </Select>
          </div>
        ) : null}
        <div className={filtros.uso === "sem_uso_recente" ? "" : "lg:col-span-2"}>
          <Label>Buscar nome</Label>
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="ex.: praia" />
        </div>
      </div>

      {selecionados.length ? (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-accent/30 bg-accent/5 p-3">
          <div className="text-sm text-white">{selecionados.length} selecionada(s)</div>
          <div className="w-52">
            <Label>Copiar para o bot</Label>
            <Select value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="Bot destino">
              <option value="">Escolha…</option>
              {(data?.bots || []).map((b) => (
                <option key={b.id} value={b.id} disabled={b.cofre.status === "quebrado" || b.cofre.status === "nao_definido"}>
                  {b.nome}
                  {b.cofre.status === "ok" ? "" : ` (${VAULT_LABEL[b.cofre.status].toLowerCase()})`}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-40">
            <Label>Pasta no destino</Label>
            <Input value={pastaDestino} onChange={(e) => setPastaDestino(e.target.value)} placeholder="mesma pasta" />
          </div>
          <Button onClick={() => void copiar()} disabled={busy || !destino}>
            Copiar
          </Button>
          <Button variant="secondary" onClick={() => void tentarDeNovo()} disabled={busy || !selecionados.some((i) => i.status === "error")}>
            Tentar de novo
          </Button>
          <Button variant="danger" onClick={() => void excluir()} disabled={busy}>
            Excluir
          </Button>
          <button type="button" className="text-xs text-fg-3 hover:text-white" onClick={() => setSel(new Set())}>
            limpar seleção
          </button>
        </div>
      ) : null}

      {msg ? <p className={`mt-3 text-sm ${msg.ok ? "text-accent" : "text-amber-300"}`}>{msg.text}</p> : null}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-2xs uppercase tracking-wide text-fg-3">
            <tr>
              <th className="w-8 py-2">
                <input
                  type="checkbox"
                  aria-label="Selecionar todas"
                  checked={todosMarcados}
                  onChange={() => setSel(todosMarcados ? new Set() : new Set(itens.map((i) => i.id)))}
                />
              </th>
              <th className="py-2 font-normal">Mídia</th>
              <th className="py-2 font-normal">Bot · cofre</th>
              <th className="py-2 font-normal">Detalhes</th>
              <th className="py-2 font-normal">Status</th>
              <th className="py-2 font-normal">Onde é usada</th>
              <th className="py-2 text-right font-normal">Entrou</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {itens.map((i) => {
              const b = botPorId.get(i.botId);
              return (
                <tr key={i.id} className={sel.has(i.id) ? "bg-white/5" : ""}>
                  <td className="py-2 align-top">
                    <input type="checkbox" aria-label={`Selecionar ${i.nome}`} checked={sel.has(i.id)} onChange={() => toggle(i.id)} />
                  </td>
                  <td className="max-w-[240px] py-2 pr-2 align-top">
                    <div className="truncate text-fg" title={i.nome}>
                      {i.tipo === "video" ? "🎬" : i.tipo === "photo" ? "🖼" : "📄"} {i.nome}
                    </div>
                    <div className="text-2xs text-fg-3">
                      {i.pasta || "(sem pasta)"} #{i.ordem}
                      {i.parte && i.partes ? ` · parte ${i.parte}/${i.partes}` : ""}
                    </div>
                  </td>
                  <td className="py-2 pr-2 align-top">
                    <div className="text-fg">{b?.nome || "?"}</div>
                    {b ? (
                      <span className={`rounded-full px-1.5 py-0.5 text-2xs ${vaultBadgeClass(b.cofre.status)}`} title={b.cofre.titulo || ""}>
                        {b.cofre.titulo || VAULT_LABEL[b.cofre.status]}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-2 align-top text-xs text-fg-2">
                    {i.tamanhoMB != null ? `${i.tamanhoMB} MB` : ""}
                    {i.duracaoSeg ? ` · ${Math.floor(i.duracaoSeg / 60)}:${String(i.duracaoSeg % 60).padStart(2, "0")}` : ""}
                    <div className="text-2xs text-fg-4">{i.origem === "gdrive" ? "Drive" : i.origem === "dropbox" ? "Dropbox" : "computador"}</div>
                  </td>
                  <td className="py-2 pr-2 align-top text-xs">
                    <span
                      className={i.status === "ready" ? "text-accent" : i.status === "error" ? "text-red-300" : "text-yellow-300"}
                      title={i.erro || ""}
                    >
                      {STATUS[i.status] || i.status}
                    </span>
                    {i.status === "error" && i.erro ? <div className="max-w-[180px] truncate text-2xs text-red-300/70" title={i.erro}>{i.erro}</div> : null}
                  </td>
                  <td className="py-2 pr-2 align-top">
                    <UsoChips u={i.uso} />
                  </td>
                  <td className="py-2 text-right align-top text-xs text-fg-3">{dataBR(i.criadoEm)}</td>
                </tr>
              );
            })}
            {data && !itens.length ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-xs text-fg-3">
                  Nenhuma mídia com esses filtros
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {data && data.filtrados > itens.length ? (
        <div className="mt-3 text-center">
          <Button variant="secondary" onClick={() => setLimite((l) => l + PAGINA)}>
            Mostrar mais ({itens.length} de {data.filtrados})
          </Button>
        </div>
      ) : null}
      <p className="mt-3 text-2xs text-fg-4">
        Copiar para outro bot baixa de novo o arquivo original do Drive/Dropbox para o cofre do destino (o arquivo do Telegram só vale no bot que importou).
        Envios do computador não podem ser copiados.
      </p>
    </Card>
  );
}

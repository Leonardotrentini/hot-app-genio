"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, CardHeader, Input, Label, PageHeader, Select } from "@/components/ui";
import { confirmar } from "@/components/feedback";
import { X1Section, type DadosX1 } from "@/components/x1-section";
import { eventoPadrao, explicarErroMeta } from "@/lib/meta-eventos";

type Modelo = { id: string; nome: string };
type Bot = { id: string; name: string; username: string | null };
type Channel = { id: string; title: string; isVault?: boolean; bot?: { name: string } | null };
type Pixel = {
  id: string;
  nome: string;
  pixelId: string;
  testEventCode: string | null;
  modeloId: string | null;
  ativo: boolean;
  evStart: string;
  evEntrou: string;
  evX1: string;
  evPix: string;
  evCompra: string;
  webhookUrl: string | null;
  temToken: boolean;
};
type LinkItem = {
  id: string;
  name: string;
  slug: string;
  botId: string | null;
  channelId: string | null;
  x1AccountId: string | null;
  trackingPixelId: string | null;
  clicks: number;
};
type Log = {
  id: string;
  destino: string;
  evento: string;
  eventName: string;
  ok: boolean;
  httpStatus: number | null;
  resposta: string | null;
  clickId: string | null;
  valorCents: number | null;
  createdAt: string;
};
type Anuncio = { campanha: string; anuncio: string; pessoas: number; starts: number; pix: number; compras: number; receita: number };
type Logs = {
  logs: Log[];
  resumo: { evento: string; ok: number; falhou: number }[];
  cliques: { cliques: number; pessoas: number; ligadas: number };
  anuncios: Anuncio[];
  saude: { pixelRowId: string; ok: boolean; resposta: string | null; createdAt: string }[];
};

const PIXEL_VAZIO = {
  nome: "",
  pixelId: "",
  token: "",
  testEventCode: "",
  modeloId: "",
  evStart: "Lead",
  evEntrou: "EntrouGrupo",
  evX1: "Contact",
  evPix: "InitiateCheckout",
  evCompra: "Purchase",
  webhookUrl: "",
};

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (parte: number, todo: number) => (todo ? `${Math.round((parte / todo) * 100)}%` : "—");

const EVENTOS: Record<string, string> = {
  start: "Start no bot",
  entrou_grupo: "Entrou no grupo",
  x1_conversa: "Chamou no x1",
  pix_gerado: "PIX gerado",
  compra: "Compra",
  teste: "Teste",
};

/** O que cada destino mede, para escolher sem adivinhar. */
const DESTINOS: Record<string, string> = {
  bot: "O anúncio abre o bot e conta “Start no bot”. Vale para qualquer bot, inclusive o que você chama de x1.",
  grupo: "O anúncio abre o convite do grupo e conta “Entrou no grupo”. Use para o grupo de prévias.",
  x1: "O anúncio abre a conversa com uma conta pessoal do Telegram, sem bot. Precisa cadastrar a conta mais abaixo.",
};

/** Vai no campo "Parâmetros de URL" do anúncio no Meta. */
const PARAMETROS_URL = "utm_source=facebook&utm_medium={{adset.name}}&utm_campaign={{campaign.name}}&utm_content={{ad.name}}";

function snippetLP() {
  return `<script>
(function(){
  function ck(n){var m=document.cookie.match('(^|;)\\\\s*'+n+'=([^;]*)');return m?decodeURIComponent(m[2]):''}
  document.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[href*="/go/"]'); if(!a) return;
    var u=new URL(a.href, location.href);
    new URLSearchParams(location.search).forEach(function(v,k){ if(!u.searchParams.has(k)) u.searchParams.set(k,v) });
    var fbp=ck('_fbp'), fbc=ck('_fbc');
    if(fbp) u.searchParams.set('fbp',fbp);
    if(fbc) u.searchParams.set('fbc',fbc);
    u.searchParams.set('lp', location.origin+location.pathname);
    a.href=u.toString();
  }, true);
})();
</script>`;
}

export default function TrackingPage() {
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [pixels, setPixels] = useState<Pixel[]>([]);
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [logs, setLogs] = useState<Logs | null>(null);
  const [x1, setX1] = useState<DadosX1>({ contas: [], conversas: [], conversas7d: 0 });
  const [pf, setPf] = useState(PIXEL_VAZIO);
  const [editId, setEditId] = useState<string | null>(null);
  const [lf, setLf] = useState({ name: "", slug: "", destino: "bot", botId: "", channelId: "", x1AccountId: "", trackingPixelId: "" });
  const [msg, setMsg] = useState("");
  const [aberto, setAberto] = useState<"pixel" | "link" | null>(null);
  const [testando, setTestando] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  async function load() {
    const j = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : []));
    const [m, b, c, p, l, g, x] = await Promise.all([
      j("/api/modelos"),
      j("/api/bots"),
      j("/api/channels"),
      j("/api/tracking/pixels"),
      j("/api/links"),
      fetch("/api/tracking/logs").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/tracking/x1").then((r) => (r.ok ? r.json() : null)),
    ]);
    setModelos(Array.isArray(m) ? m : m.modelos || []);
    setBots(b);
    setChannels(c);
    setPixels(p);
    setLinks(l);
    setLogs(g);
    if (x) setX1(x);
  }

  useEffect(() => {
    load();
  }, []);

  const nomeModelo = useMemo(() => Object.fromEntries(modelos.map((m) => [m.id, m.nome])), [modelos]);
  const nomePixel = useMemo(() => Object.fromEntries(pixels.map((p) => [p.id, p.nome])), [pixels]);

  async function salvarPixel(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    const body = {
      ...pf,
      token: pf.token || undefined,
      testEventCode: pf.testEventCode || null,
      modeloId: pf.modeloId || null,
      webhookUrl: pf.webhookUrl || null,
    };
    const res = await fetch(editId ? `/api/tracking/pixels/${editId}` : "/api/tracking/pixels", {
      method: editId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) return setMsg(data.error || "Erro ao salvar");
    setMsg(editId ? "Pixel atualizado" : "Pixel criado");
    setPf(PIXEL_VAZIO);
    setEditId(null);
    setAberto(null);
    load();
  }

  function editar(p: Pixel) {
    setEditId(p.id);
    setAberto("pixel");
    setPf({
      nome: p.nome,
      pixelId: p.pixelId,
      token: "",
      testEventCode: p.testEventCode || "",
      modeloId: p.modeloId || "",
      evStart: p.evStart,
      evEntrou: p.evEntrou,
      evX1: p.evX1,
      evPix: p.evPix,
      evCompra: p.evCompra,
      webhookUrl: p.webhookUrl || "",
    });
  }

  async function sairDoTeste(p: Pixel) {
    const r = await fetch(`/api/tracking/pixels/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ testEventCode: null }),
    });
    setMsg(r.ok ? `${p.nome}: código de teste removido. Os eventos agora vão como reais.` : "Não consegui remover o código de teste. Tente de novo.");
    load();
  }

  async function copiar(texto: string, aviso: string) {
    await navigator.clipboard.writeText(texto).then(() => setMsg(aviso), () => setMsg("Não consegui copiar. Selecione o texto e copie à mão."));
  }

  async function excluirLink(l: LinkItem) {
    if (!(await confirmar({ titulo: `Excluir o link "${l.name}"?`, descricao: "Anúncios que usam este link param de levar ao Telegram.", acao: "Excluir", perigo: true }))) return;
    const r = await fetch(`/api/links/${l.id}`, { method: "DELETE" });
    setMsg(r.ok ? "Link excluído" : "Não consegui excluir o link. Tente de novo.");
    load();
  }

  async function alternar(p: Pixel) {
    await fetch(`/api/tracking/pixels/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ativo: !p.ativo }),
    });
    load();
  }

  async function excluir(p: Pixel) {
    if (!(await confirmar({ titulo: `Excluir o pixel "${p.nome}"?`, acao: "Excluir", perigo: true }))) return;
    await fetch(`/api/tracking/pixels/${p.id}`, { method: "DELETE" });
    load();
  }

  async function testar(p: Pixel) {
    setTestando(p.id);
    const r = await fetch(`/api/tracking/pixels/${p.id}/test`, { method: "POST" }).then((x) => x.json());
    setTestando(null);
    setMsg(r.ok ? `Teste enviado para ${p.nome} ✓` : `${p.nome} recusou o teste. ${r.error || explicarErroMeta(r.resposta)}`);
    load();
  }

  async function criarLink(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    const slug = lf.slug || lf.name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const body = {
      name: lf.name,
      slug,
      botId: lf.destino === "bot" ? lf.botId || null : null,
      botIdsJson: JSON.stringify(lf.destino === "bot" && lf.botId ? [lf.botId] : []),
      channelId: lf.destino === "grupo" ? lf.channelId || null : null,
      x1AccountId: lf.destino === "x1" ? lf.x1AccountId || null : null,
      trackingPixelId: lf.trackingPixelId || null,
      source: "facebook",
    };
    const res = await fetch("/api/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) return setMsg(data.error || "Erro ao criar link");
    setMsg(`Link criado: ${origin}/go/${slug}`);
    setLf({ ...lf, name: "", slug: "" });
    setAberto(null);
    load();
  }

  async function mudarPixelDoLink(l: LinkItem, trackingPixelId: string) {
    await fetch(`/api/links/${l.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackingPixelId: trackingPixelId || null }),
    });
    load();
  }

  const resumo = (evento: string) => logs?.resumo.find((r) => r.evento === evento) ?? { ok: 0, falhou: 0 };
  const cliques = logs?.cliques ?? { cliques: 0, pessoas: 0, ligadas: 0 };
  // grupo e x1 só aparecem quando são usados: zerados, confundem quem anuncia direto para o bot
  const usados = (["start", "entrou_grupo", "x1_conversa", "pix_gerado", "compra"] as const).filter(
    (ev) => !["entrou_grupo", "x1_conversa"].includes(ev) || resumo(ev).ok || resumo(ev).falhou,
  );
  const comErro = pixels.flatMap((p) => {
    const s = logs?.saude.find((x) => x.pixelRowId === p.id);
    return p.ativo && s && !s.ok ? [{ p, motivo: explicarErroMeta(s.resposta) }] : [];
  });
  const guia = pixels.find((p) => p.ativo);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Marketing"
        title="Rastreamento"
        subtitle="Do clique no anúncio até a compra. Cada conversão vai para o Meta uma vez só, na hora em que acontece."
      />

      {msg ? <Card className="text-sm text-accent">{msg}</Card> : null}

      {comErro.map(({ p, motivo }) => (
        <Card key={p.id} className="text-sm text-red-300">
          <b>{p.nome}: o Meta está recusando os eventos.</b> {motivo}
        </Card>
      ))}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <div className="text-xs text-fg-3">Pessoas que clicaram (7d)</div>
          <div className="mt-1 text-lg font-semibold text-white">{cliques.pessoas}</div>
          <div className="text-xs text-fg-3">{cliques.cliques} toques no botão</div>
        </Card>
        {usados.map((ev) => {
          const r = resumo(ev);
          return (
            <Card key={ev}>
              <div className="text-xs text-fg-3">{EVENTOS[ev]} (7d)</div>
              <div className="mt-1 text-lg font-semibold text-white">{r.ok}</div>
              <div className={`text-xs ${r.falhou ? "text-red-300" : "text-fg-3"}`}>
                {r.falhou
                  ? `${r.falhou} não ${r.falhou === 1 ? "chegou" : "chegaram"} ao Meta`
                  : ev === "start"
                    ? `${pct(cliques.ligadas, cliques.pessoas)} de quem clicou`
                    : ev === "compra"
                      ? `${pct(r.ok, resumo("pix_gerado").ok)} dos PIX`
                      : "todos chegaram ao Meta"}
              </div>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Pixels</h2>
            <Button size="sm" variant="secondary" onClick={() => { setEditId(null); setPf(PIXEL_VAZIO); setAberto(aberto === "pixel" ? null : "pixel"); }}>Novo pixel</Button>
          </div>
          {pixels.length === 0 ? <Card className="text-sm text-fg-3">Nenhum pixel ainda.</Card> : null}
          {pixels.map((p) => (
            <Card key={p.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-white">{p.nome}</div>
                  <div className="text-xs text-fg-3">
                    Pixel {p.pixelId} · {p.modeloId ? `Modelo: ${nomeModelo[p.modeloId] ?? "?"}` : "Só operações"}
                    {p.testEventCode ? ` · teste ${p.testEventCode}` : ""}
                  </div>
                  <div className="mt-1 text-xs text-fg-3">
                    {p.evStart} · {p.evEntrou} · {p.evX1} · {p.evPix} · {p.evCompra}
                  </div>
                  {p.testEventCode ? (
                    <div className="mt-2 text-xs text-amber-300">
                      Em teste: os eventos aparecem em “Testar eventos” do Meta. Antes de rodar anúncio,{" "}
                      <button type="button" className="underline hover:text-amber-200" onClick={() => sairDoTeste(p)}>
                        tire o código de teste
                      </button>
                      .
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={p.ativo ? "success" : "neutral"} dot>{p.ativo ? "Ativo" : "Pausado"}</Badge>
                  <Button size="sm" variant="secondary" loading={testando === p.id} onClick={() => testar(p)}>Testar</Button>
                  <Button size="sm" variant="secondary" onClick={() => editar(p)}>Editar</Button>
                  <Button size="sm" variant="secondary" onClick={() => alternar(p)}>{p.ativo ? "Pausar" : "Ativar"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => excluir(p)}>Excluir</Button>
                </div>
              </div>
            </Card>
          ))}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Links rastreados</h2>
            <Button size="sm" variant="secondary" onClick={() => { setAberto(aberto === "link" ? null : "link"); }}>Novo link</Button>
          </div>
          {links.length === 0 ? <Card className="text-sm text-fg-3">Nenhum link ainda.</Card> : null}
          {links.map((l) => (
            <Card key={l.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-white">{l.name}</div>
                  <div className="truncate text-sm text-accent">{origin}/go/{l.slug}</div>
                  <div className="text-xs text-fg-3">
                    {l.x1AccountId ? "→ x1" : l.channelId ? "→ grupo" : "→ bot"} · {l.clicks} cliques
                    {l.trackingPixelId ? ` · pixel ${nomePixel[l.trackingPixelId] ?? "?"}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => copiar(`${origin}/go/${l.slug}`, "Link copiado")}>Copiar link</Button>
                  <Button size="sm" variant="ghost" onClick={() => excluirLink(l)}>Excluir</Button>
                </div>
                <Select className="max-w-[200px]" value={l.trackingPixelId ?? ""} onChange={(e) => mudarPixelDoLink(l, e.target.value)}>
                  <option value="">Sem pixel de operação</option>
                  {pixels.map((p) => (
                    <option key={p.id} value={p.id}>{p.nome}</option>
                  ))}
                </Select>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {aberto === "pixel" ? (
        <Card>
          <CardHeader
            title={editId ? "Editar pixel" : "Novo pixel"}
            description="Pixel da modelo dispara para todos os bots dela. Sem modelo = só para os links (operações) que apontarem para ele."
          />
          <form onSubmit={salvarPixel} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Nome</Label>
                <Input value={pf.nome} onChange={(e) => setPf({ ...pf, nome: e.target.value })} placeholder="Thayna — LP" required />
              </div>
              <div>
                <Label>Pixel ID</Label>
                <Input value={pf.pixelId} onChange={(e) => setPf({ ...pf, pixelId: e.target.value.trim() })} placeholder="1234567890" required />
              </div>
            </div>
            <div>
              <Label>Token da API de Conversões {editId ? "(deixe vazio para manter)" : ""}</Label>
              <Input type="password" value={pf.token} onChange={(e) => setPf({ ...pf, token: e.target.value })} placeholder="EAAB..." required={!editId} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Modelo</Label>
                <Select value={pf.modeloId} onChange={(e) => setPf({ ...pf, modeloId: e.target.value })}>
                  <option value="">— só operações (links) —</option>
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>{m.nome}</option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Código de teste (opcional)</Label>
                <Input value={pf.testEventCode} onChange={(e) => setPf({ ...pf, testEventCode: e.target.value })} placeholder="TEST12345" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Evento: start no bot</Label>
                <Input value={pf.evStart} onChange={(e) => setPf({ ...pf, evStart: e.target.value })} />
              </div>
              <div>
                <Label>Evento: entrou no grupo</Label>
                <Input value={pf.evEntrou} onChange={(e) => setPf({ ...pf, evEntrou: e.target.value })} />
              </div>
              <div>
                <Label>Evento: chamou no x1</Label>
                <Input value={pf.evX1} onChange={(e) => setPf({ ...pf, evX1: e.target.value })} />
              </div>
              <div>
                <Label>Evento: PIX gerado</Label>
                <Input value={pf.evPix} onChange={(e) => setPf({ ...pf, evPix: e.target.value })} />
              </div>
              <div>
                <Label>Evento: compra</Label>
                <Input value={pf.evCompra} onChange={(e) => setPf({ ...pf, evCompra: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-fg-3">
              Variáveis: <code>{"{bot}"}</code> nome do bot, <code>{"{canal}"}</code> nome do grupo, <code>{"{conta}"}</code> conta do x1, <code>{"{modelo}"}</code>. Ex.: <code>Start_{"{bot}"}</code> vira{" "}
              <code>Start_Thayna_VIP</code>. Todo evento também leva <code>bot_name</code>, <code>canal</code>, <code>modelo</code>, <code>operacao</code> e UTMs no
              custom_data, para montar conversões personalizadas. Prefira nomes padrão do Meta (<code>Lead</code>, <code>InitiateCheckout</code>, <code>Purchase</code>): os outros só aparecem no
              anúncio com uma conversão personalizada.
            </p>
            <div>
              <Label>Webhook extra (pode deixar em branco)</Label>
              <Input value={pf.webhookUrl} onChange={(e) => setPf({ ...pf, webhookUrl: e.target.value })} placeholder="https://…" />
              <p className="mt-1 text-xs text-fg-3">
                O Meta não precisa disto. Serve só para mandar uma cópia de cada conversão para outra ferramenta, como n8n, Make ou uma planilha: cole aqui o endereço que ela der.
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="submit">{editId ? "Salvar" : "Adicionar pixel"}</Button>
              {editId ? (
                <Button type="button" variant="secondary" onClick={() => { setEditId(null); setPf(PIXEL_VAZIO); setAberto(null); }}>
                  Cancelar
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}

      {aberto === "link" ? (
        <Card>
          <CardHeader
            title="Novo link rastreado (operação)"
            description="Use este link no botão da LP ou na bio do perfil. Cada clique grava fbclid/fbp/IP/UTMs e é ligado ao usuário quando ele dá /start, entra no grupo ou chama no x1."
          />
          <form onSubmit={criarLink} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Nome da operação</Label>
                <Input value={lf.name} onChange={(e) => setLf({ ...lf, name: e.target.value })} placeholder="LP Thayna" required />
              </div>
              <div>
                <Label>Slug</Label>
                <Input value={lf.slug} onChange={(e) => setLf({ ...lf, slug: e.target.value })} placeholder="lp-thayna" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Destino</Label>
                <Select value={lf.destino} onChange={(e) => setLf({ ...lf, destino: e.target.value })}>
                  <option value="bot">Bot (start)</option>
                  <option value="grupo">Grupo / canal (convite por clique)</option>
                  <option value="x1">Conta pessoal (x1 sem bot)</option>
                </Select>
              </div>
              {lf.destino === "bot" ? (
                <div>
                  <Label>Bot</Label>
                  <Select value={lf.botId} onChange={(e) => setLf({ ...lf, botId: e.target.value })} required>
                    <option value="">Escolha…</option>
                    {bots.map((b) => (
                      <option key={b.id} value={b.id}>{b.name} {b.username ? `@${b.username}` : ""}</option>
                    ))}
                  </Select>
                </div>
              ) : lf.destino === "x1" ? (
                <div>
                  <Label>Conta pessoal</Label>
                  <Select value={lf.x1AccountId} onChange={(e) => setLf({ ...lf, x1AccountId: e.target.value })} required>
                    <option value="">{x1.contas.length ? "Escolha…" : "Nenhuma conta cadastrada"}</option>
                    {x1.contas.map((a) => (
                      <option key={a.id} value={a.id}>{a.nome} (@{a.username})</option>
                    ))}
                  </Select>
                </div>
              ) : (
                <div>
                  <Label>Grupo / canal</Label>
                  <Select value={lf.channelId} onChange={(e) => setLf({ ...lf, channelId: e.target.value })} required>
                    <option value="">Escolha…</option>
                    {channels.filter((c) => !c.isVault).map((c) => (
                      <option key={c.id} value={c.id}>{c.title}{c.bot?.name ? ` (${c.bot.name})` : ""}</option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
            <p className="text-xs text-fg-3">{DESTINOS[lf.destino]}</p>
            <div>
              <Label>Pixel da operação</Label>
              <Select value={lf.trackingPixelId} onChange={(e) => setLf({ ...lf, trackingPixelId: e.target.value })}>
                <option value="">— só o pixel da modelo (recomendado) —</option>
                {pixels.map((p) => (
                  <option key={p.id} value={p.id}>{p.nome} ({p.pixelId})</option>
                ))}
              </Select>
            </div>
            <Button type="submit">Gerar link</Button>
          </form>
        </Card>
      ) : null}

      <Card flush>
        <div className="p-5 pb-0">
          <CardHeader
            title="Resultado por anúncio (7 dias)"
            description="Do clique à compra, pelas UTMs do link. Conta pessoas, não toques. Cruze com o gasto de cada anúncio no Meta."
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-fg-3">
              <tr>
                <th className="px-5 py-2 font-medium">Campanha / anúncio</th>
                <th className="px-3 py-2 text-right font-medium">Clicaram</th>
                <th className="px-3 py-2 text-right font-medium">Start</th>
                <th className="px-3 py-2 text-right font-medium">Clique → start</th>
                <th className="px-3 py-2 text-right font-medium">PIX</th>
                <th className="px-3 py-2 text-right font-medium">Compras</th>
                <th className="px-5 py-2 text-right font-medium">Receita</th>
              </tr>
            </thead>
            <tbody>
              {(logs?.anuncios ?? []).map((a) => (
                <tr key={`${a.campanha}|${a.anuncio}`} className="border-t border-line text-fg-2">
                  <td className="px-5 py-2">
                    <div className="text-white">{a.campanha}</div>
                    {a.anuncio ? <div className="text-fg-3">{a.anuncio}</div> : null}
                  </td>
                  <td className="px-3 py-2 text-right">{a.pessoas}</td>
                  <td className="px-3 py-2 text-right">{a.starts}</td>
                  <td className="px-3 py-2 text-right">{pct(a.starts, a.pessoas)}</td>
                  <td className="px-3 py-2 text-right">{a.pix}</td>
                  <td className="px-3 py-2 text-right">{a.compras}</td>
                  <td className="px-5 py-2 text-right">{a.receita ? brl(a.receita) : "—"}</td>
                </tr>
              ))}
              {!logs?.anuncios.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-fg-3">Nenhum clique ainda.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Qual evento escolher no anúncio"
            description="No conjunto de anúncios, confira se o pixel é o mesmo daqui. Depois escolha o evento de conversão:"
          />
          {guia ? (
            <ul className="space-y-2 text-sm text-fg-2">
              {([
                [guia.evStart, "abriu o bot de verdade. Use para começar."],
                [guia.evPix, "gerou um PIX. Use quando tiver volume de PIX todo dia."],
                [guia.evCompra, "pagou, com o valor da venda. Use quando já houver vendas todo dia."],
              ] as const).map(([nome, texto]) => (
                <li key={nome}>
                  <code className="text-white">{nome}</code>: {texto}
                  {nome.includes("{") || !eventoPadrao(nome) ? (
                    <span className="text-amber-300"> Este nome não é padrão do Meta: só aparece no anúncio se você criar uma conversão personalizada.</span>
                  ) : null}
                </li>
              ))}
              <li className="text-fg-3">
                <code>Contact</code>, se aparecer, é só o toque no botão da página: a pessoa pode não ter aberto o bot.
              </li>
            </ul>
          ) : (
            <p className="text-sm text-fg-3">Cadastre um pixel para ver os eventos.</p>
          )}
        </Card>
        <Card>
          <CardHeader
            title="Onde colar no Meta"
            description="Sem página: cole o link /go direto no campo “URL do site” do anúncio. Com página (LP): cole o link no botão dela e ponha o script abaixo. Nos dois casos, cole isto em “Parâmetros de URL”:"
            actions={<Button size="sm" variant="secondary" onClick={() => copiar(PARAMETROS_URL, "Parâmetros copiados")}>Copiar</Button>}
          />
          <code className="block text-xs break-all text-fg-2">{PARAMETROS_URL}</code>
        </Card>
      </div>

      <X1Section dados={x1} bots={bots} recarregar={load} />

      <Card>
        <CardHeader
          title="Script da LP"
          description="Cole antes do </body> da landing page (depois do Pixel do Meta). Ele repassa fbclid, _fbp, _fbc e UTMs para qualquer botão que aponte para /go/…"
          actions={
            <Button size="sm" variant="secondary" onClick={() => copiar(snippetLP(), "Script copiado")}>
              Copiar
            </Button>
          }
        />
        <pre className="overflow-x-auto rounded-lg bg-black/40 p-3 text-xs text-fg-2">{snippetLP()}</pre>
      </Card>

      <Card flush>
        <div className="p-5 pb-0">
          <CardHeader title="Últimos disparos" description="Cada envio para a API de Conversões e para o webhook, e o que foi ignorado (conta de teste ou PIX repetido em 24 h)." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-fg-3">
              <tr>
                <th className="px-5 py-2 font-medium">Quando</th>
                <th className="px-3 py-2 font-medium">Conversão</th>
                <th className="px-3 py-2 font-medium">Evento</th>
                <th className="px-3 py-2 font-medium">Destino</th>
                <th className="px-3 py-2 font-medium">Clique</th>
                <th className="px-3 py-2 font-medium">Valor</th>
                <th className="px-5 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {(logs?.logs ?? []).map((g) => (
                <tr key={g.id} className="border-t border-line text-fg-2">
                  <td className="px-5 py-2 whitespace-nowrap">{new Date(g.createdAt).toLocaleString("pt-BR")}</td>
                  <td className="px-3 py-2">{EVENTOS[g.evento] ?? g.evento}</td>
                  <td className="px-3 py-2 font-mono text-xs">{g.eventName}</td>
                  <td className="px-3 py-2">{g.destino === "capi" ? "API Conversões" : g.destino === "ignorado" ? "Não enviado" : "Webhook"}</td>
                  <td className="px-3 py-2">{g.clickId ? <Badge tone="info">anúncio</Badge> : <span className="text-fg-4">orgânico</span>}</td>
                  <td className="px-3 py-2">{g.valorCents != null ? brl(g.valorCents) : "—"}</td>
                  <td className="px-5 py-2" title={g.ok || g.destino === "ignorado" ? "" : explicarErroMeta(g.resposta)}>
                    {g.destino === "ignorado" ? (
                      <Badge tone="neutral" dot>{(g.resposta || "ignorado").replace(/^i/, "I")}</Badge>
                    ) : (
                      <Badge tone={g.ok ? "success" : "danger"} dot>{g.ok ? "OK" : `Erro ${g.httpStatus ?? ""}`}</Badge>
                    )}
                  </td>
                </tr>
              ))}
              {!logs?.logs.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-fg-3">Nenhum disparo ainda.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

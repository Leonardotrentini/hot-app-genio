"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { Barras, Delta, Kpi, MiniBar, brl, pctTxt } from "@/components/insights-ui";

type Resumo = {
  postsEnviados: number;
  postsFalhados: number;
  reacoes: number;
  starts: number;
  pix: number;
  vendas: number;
  receitaCents: number;
  entradas: number;
  saidas: number;
  conversao: number | null;
};
type Canal = {
  id: string;
  titulo: string;
  bot: string;
  ativo: boolean;
  membrosAtivos: number;
  entradas7d: number;
  saidas7d: number;
  ultimoPost: string | null;
  proximoPost: string | null;
  agendados: number;
  agendados48h: number;
  agenda: { dia: string; posts: number }[];
  bot_no_canal: { status: string; podePostar: boolean } | null;
};
type Grupo = { grupo: string; posts: number; reacoesPorPost: number; startsPorPost: number; vendas: number; receitaCents: number; conversao: number | null };
type Post = {
  id: string;
  canal: string;
  sentAt: string;
  tipo: string;
  texto: string;
  temLink: boolean;
  midias: string[];
  usoDaMidia: number | null;
  reacoes: number;
  starts: number;
  pix: number;
  vendas: number;
  receitaCents: number;
};
type Insights = {
  canais: Canal[];
  resumo: Resumo;
  resumoAnterior: Resumo | null;
  temReacoes: boolean;
  mapaCalor: { dia: number; hora: number; posts: number; starts: number; reacoes: number; vendas: number }[];
  porTipo: Grupo[];
  porTexto: Grupo[];
  porLink: Grupo[];
  fadiga: Grupo[];
  crescimento: { dia: string; entradas: number; saidas: number; posts: number; starts: number }[];
  posts: Post[];
  totalPosts: number;
  sacadas: { nivel: "bom" | "atencao" | "info"; texto: string }[];
  diasSemana: string[];
};

const TZ = "America/Sao_Paulo";
const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const diaCurto = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const TIPO_LABEL: Record<string, string> = { video: "Vídeo", foto: "Foto", album: "Álbum", texto: "Só texto", arquivo: "Arquivo" };
const NIVEL: Record<string, { icone: string; cls: string }> = {
  bom: { icone: "▲", cls: "border-accent/30 text-accent" },
  atencao: { icone: "!", cls: "border-amber-400/30 text-amber-300" },
  info: { icone: "i", cls: "border-sky-400/30 text-sky-300" },
};

function proximosDias(n: number) {
  const out: string[] = [];
  const hoje = new Date(Date.now() - 3 * 3600_000);
  hoje.setUTCHours(0, 0, 0, 0);
  for (let i = 0; i < n; i++) out.push(new Date(hoje.getTime() + i * 86400_000).toISOString().slice(0, 10));
  return out;
}

/** Calendário dos próximos 14 dias: cada quadrado é um dia; mais escuro = mais posts. Buraco = vermelho. */
function Agenda({ agenda }: { agenda: Canal["agenda"] }) {
  const dias = proximosDias(14);
  const max = Math.max(1, ...agenda.map((a) => a.posts));
  return (
    <div className="flex gap-[2px]">
      {dias.map((d) => {
        const n = agenda.find((a) => a.dia === d)?.posts || 0;
        return (
          <div
            key={d}
            title={`${diaCurto(d)}: ${n ? `${n} post(s) agendado(s)` : "nada agendado"}`}
            className={`h-4 w-3 rounded-[3px] ${n ? "" : "border border-red-400/40"}`}
            style={n ? { background: `rgba(157,255,20,${0.25 + 0.75 * (n / max)})` } : undefined}
          />
        );
      })}
    </div>
  );
}

const METRICAS = {
  posts: { label: "Posts enviados", valor: (c: Insights["mapaCalor"][number]) => c.posts, fmt: (v: number) => String(v) },
  starts: { label: "/start por post", valor: (c: Insights["mapaCalor"][number]) => c.starts / c.posts, fmt: (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) },
  reacoes: { label: "Reações por post", valor: (c: Insights["mapaCalor"][number]) => c.reacoes / c.posts, fmt: (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) },
  vendas: { label: "Vendas", valor: (c: Insights["mapaCalor"][number]) => c.vendas, fmt: (v: number) => String(v) },
} as const;

function MapaCalor({ data }: { data: Insights }) {
  const [metrica, setMetrica] = useState<keyof typeof METRICAS>(data.resumo.starts ? "starts" : "posts");
  const m = METRICAS[metrica];
  const cel = new Map(data.mapaCalor.map((c) => [`${c.dia}|${c.hora}`, c]));
  const max = Math.max(0, ...data.mapaCalor.map((c) => m.valor(c)));
  const melhor = data.mapaCalor.find((c) => max > 0 && m.valor(c) === max);
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-white">Melhores horários (dia × hora, Brasília)</h3>
          <p className="text-xs text-white/40">
            Mais escuro = melhor. Quadrado vazio = nenhum post nesse horário.
            {melhor ? ` Melhor: ${data.diasSemana[melhor.dia]} ${melhor.hora}h (${m.fmt(max)}).` : ""}
          </p>
        </div>
        <Select value={metrica} onChange={(e) => setMetrica(e.target.value as keyof typeof METRICAS)} aria-label="Métrica do mapa" className="!w-48">
          {Object.entries(METRICAS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          {data.diasSemana.map((nome, dia) => (
            <div key={nome} className="mb-[2px] flex items-center gap-[2px]">
              <div className="w-8 text-[10px] text-white/40">{nome}</div>
              {Array.from({ length: 24 }, (_, hora) => {
                const c = cel.get(`${dia}|${hora}`);
                const v = c ? m.valor(c) : 0;
                return (
                  <div
                    key={hora}
                    className={`h-5 flex-1 rounded-[3px] ${c ? "" : "bg-white/[0.03]"}`}
                    style={c ? { background: max > 0 && v > 0 ? `rgba(157,255,20,${0.15 + 0.85 * (v / max)})` : "rgba(255,255,255,0.08)" } : undefined}
                    title={
                      c
                        ? `${nome} ${hora}h · ${c.posts} post(s) · ${c.starts} /start · ${c.reacoes} reações · ${c.vendas} venda(s)`
                        : `${nome} ${hora}h · sem posts`
                    }
                  />
                );
              })}
            </div>
          ))}
          <div className="flex gap-[2px] pl-[34px]">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="flex-1 text-center text-[10px] text-white/35">
                {h % 3 === 0 ? `${h}h` : ""}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

function TabelaGrupos({ titulo, grupos, nome = (g) => g }: { titulo: string; grupos: Grupo[]; nome?: (g: string) => string }) {
  const max = Math.max(0, ...grupos.map((g) => g.startsPorPost));
  return (
    <Card>
      <h3 className="mb-2 text-sm font-medium text-white">{titulo}</h3>
      {!grupos.length ? (
        <p className="py-4 text-center text-xs text-white/40">Sem posts no período</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-left text-[10px] uppercase tracking-wide text-white/40">
            <tr>
              <th className="py-1 font-normal" />
              <th className="py-1 text-right font-normal">Posts</th>
              <th className="py-1 text-right font-normal">/start por post</th>
              <th className="py-1 text-right font-normal">Reações/post</th>
              <th className="py-1 text-right font-normal">Vendas</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <tr key={g.grupo} className="border-t border-white/5">
                <td className="py-1.5 text-white/80">{nome(g.grupo)}</td>
                <td className="py-1.5 text-right text-white/70">{g.posts}</td>
                <td className="w-28 py-1.5 text-right text-white">
                  {g.startsPorPost.toLocaleString("pt-BR")}
                  <MiniBar v={g.startsPorPost} max={max} />
                </td>
                <td className="py-1.5 text-right text-white/70">{g.reacoesPorPost.toLocaleString("pt-BR")}</td>
                <td className="py-1.5 text-right text-white/70">
                  {g.vendas}
                  {g.receitaCents ? <span className="text-white/40"> · {brl(g.receitaCents)}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

type Ordem = "starts" | "vendas" | "reacoes" | "data";

function InsightsCanais() {
  const params = useSearchParams();
  const [channelId, setChannelId] = useState(params.get("channelId") || "");
  const [dias, setDias] = useState(params.get("dias") || "30");
  const [desde, setDesde] = useState("");
  const [ate, setAte] = useState("");
  const [data, setData] = useState<Insights | null>(null);
  const [canais, setCanais] = useState<Canal[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [ordem, setOrdem] = useState<Ordem>("starts");

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (channelId) q.set("channelId", channelId);
    if (dias === "custom") {
      if (desde) q.set("desde", desde);
      if (ate) q.set("ate", ate);
    } else q.set("dias", dias);
    return q.toString();
  }, [channelId, dias, desde, ate]);

  useEffect(() => {
    if (dias === "custom" && !desde) return;
    let vivo = true;
    fetch(`/api/channel-insights?${query}`)
      .then(async (r) => {
        const d = await r.json();
        if (!vivo) return;
        if (!r.ok) {
          setErro(d.error || "Erro ao carregar");
          setData(null);
        } else {
          setErro("");
          setData(d);
          // a lista do filtro de canal vem da primeira carga sem filtro
          if (!channelId) setCanais(d.canais);
        }
      })
      .catch((e) => vivo && setErro(String(e)))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [query, dias, desde, channelId]);

  const r = data?.resumo;
  const a = data?.resumoAnterior ?? undefined;
  const posts = useMemo(() => {
    const p = [...(data?.posts || [])];
    if (ordem === "data") p.sort((x, y) => y.sentAt.localeCompare(x.sentAt));
    else p.sort((x, y) => y[ordem] - x[ordem] || y.starts - x.starts);
    return p;
  }, [data, ordem]);
  const cres = data?.crescimento || [];
  const rotulo = (i: number) => (cres.length <= 10 || i % Math.ceil(cres.length / 8) === 0 ? diaCurto(cres[i].dia) : null);

  return (
    <div>
      <style>{"@media print { aside, nav, .no-print { display: none !important; } main { padding: 0 !important; } }"}</style>
      <PageHeader
        title="Insights dos canais"
        subtitle="O que cada post gerou (reações, /start pelo link do post, PIX e vendas), melhores horários e crescimento. Usa o filtro de modelo do menu."
      />

      <Card className="no-print mb-6 !p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label>Canal</Label>
            <Select value={channelId} onChange={(e) => setChannelId(e.target.value)} aria-label="Canal">
              <option value="">Todos os canais</option>
              {canais.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.titulo}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Período</Label>
            <Select value={dias} onChange={(e) => setDias(e.target.value)} aria-label="Período">
              <option value="1">Últimas 24 h</option>
              <option value="7">Últimos 7 dias</option>
              <option value="30">Últimos 30 dias</option>
              <option value="90">Últimos 90 dias</option>
              <option value="custom">Personalizado</option>
            </Select>
          </div>
          {dias === "custom" ? (
            <>
              <div>
                <Label>De</Label>
                <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
              </div>
              <div>
                <Label>Até</Label>
                <Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
              </div>
            </>
          ) : null}
          <div className="flex items-end gap-2 lg:col-start-5">
            <Button variant="secondary" onClick={() => window.print()} disabled={!data}>
              Gerar relatório (PDF)
            </Button>
          </div>
        </div>
      </Card>

      {erro ? <p className="mb-4 text-sm text-red-300">{erro}</p> : null}
      {carregando && !data ? <p className="text-sm text-white/50">Carregando…</p> : null}

      {data && r ? (
        <div className="space-y-6">
          {data.sacadas.length ? (
            <Card>
              <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em] text-white">Sacadas do período</h2>
              <ul className="space-y-2">
                {data.sacadas.map((s) => (
                  <li key={s.texto} className="flex gap-2 text-sm text-white/85">
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${NIVEL[s.nivel].cls}`}>
                      {NIVEL[s.nivel].icone}
                    </span>
                    {s.texto}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi
              label="Posts enviados"
              value={r.postsEnviados}
              sub={r.postsFalhados ? <span className="text-xs text-red-300">{r.postsFalhados} falharam</span> : <Delta atual={r.postsEnviados} anterior={a?.postsEnviados} />}
            />
            <Kpi label="/start dos posts" value={r.starts} sub={<Delta atual={r.starts} anterior={a?.starts} />} />
            <Kpi label="PIX gerados" value={r.pix} sub={<Delta atual={r.pix} anterior={a?.pix} />} />
            <Kpi
              label="Vendas dos posts"
              value={r.vendas}
              sub={<span className="text-xs text-white/50">{brl(r.receitaCents)} · conv. {pctTxt(r.conversao)}</span>}
            />
            <Kpi
              label="Reações"
              value={data.temReacoes ? r.reacoes : "—"}
              sub={data.temReacoes ? <Delta atual={r.reacoes} anterior={a?.reacoes} /> : <span className="text-xs text-white/40">aguardando reações</span>}
            />
            <Kpi
              label="Membros"
              value={`+${r.entradas} / −${r.saidas}`}
              sub={<span className={`text-xs ${r.entradas - r.saidas >= 0 ? "text-accent" : "text-red-300"}`}>saldo {r.entradas - r.saidas >= 0 ? "+" : ""}{r.entradas - r.saidas}</span>}
            />
          </div>

          <Card>
            <h2 className="mb-1 text-[15px] font-medium tracking-[-0.01em] text-white">Canais</h2>
            <p className="mb-3 text-xs text-white/40">Agenda dos próximos 14 dias: quadrado verde = dia com post agendado (mais escuro = mais posts); contorno vermelho = buraco.</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-white/40">
                  <tr>
                    <th className="py-2 font-normal">Canal</th>
                    <th className="py-2 font-normal">Bot no canal</th>
                    <th className="py-2 pr-4 text-right font-normal" title="Assinantes com acesso ativo (pagos)">Assinantes</th>
                    <th className="py-2 pr-6 text-right font-normal" title="Entradas e saídas do canal nos últimos 7 dias">Entrou/saiu 7d</th>
                    <th className="py-2 pr-4 font-normal">Último post</th>
                    <th className="py-2 font-normal">Próximo</th>
                    <th className="py-2 font-normal">Agenda (14 dias)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {data.canais.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2">
                        <div className="text-white">{c.titulo}</div>
                        <div className="text-[11px] text-white/40">{c.bot}</div>
                      </td>
                      <td className="py-2 text-xs">
                        {!c.bot_no_canal ? (
                          <span
                            className="text-white/40"
                            title="O Telegram ainda não mandou as permissões do bot neste canal (chega quando o bot é promovido ou alterado). Se os posts estão saindo, está tudo certo."
                          >
                            sem registro
                          </span>
                        ) : c.bot_no_canal.status === "administrator" && c.bot_no_canal.podePostar ? (
                          <span className="text-accent">admin ✓</span>
                        ) : (
                          <span className="text-red-300">{c.bot_no_canal.status === "administrator" ? "sem permissão de postar" : c.bot_no_canal.status}</span>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-right text-white/80">{c.membrosAtivos}</td>
                      <td className="whitespace-nowrap py-2 pr-6 text-right text-xs">
                        <span className="text-accent">+{c.entradas7d}</span> <span className="text-red-300">−{c.saidas7d}</span>
                      </td>
                      <td className="whitespace-nowrap py-2 pr-4 text-xs text-white/60">{c.ultimoPost ? dataHora(c.ultimoPost) : "—"}</td>
                      <td className="py-2 text-xs text-white/60">
                        {c.proximoPost ? dataHora(c.proximoPost) : <span className="text-amber-300">nada agendado</span>}
                        {c.agendados ? <div className="text-[11px] text-white/35">{c.agendados} na fila</div> : null}
                      </td>
                      <td className="py-2">
                        <Agenda agenda={c.agenda} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <MapaCalor data={data} />

          <div className="grid gap-4 lg:grid-cols-3">
            <Barras
              titulo="Posts por dia"
              dados={cres.map((d) => ({ x: d.dia, v: d.posts, dica: `${diaCurto(d.dia)}: ${d.posts} post(s), ${d.starts} /start` }))}
              rotuloX={rotulo}
            />
            <Barras
              titulo="Entraram no canal"
              dados={cres.map((d) => ({ x: d.dia, v: d.entradas, dica: `${diaCurto(d.dia)}: +${d.entradas} (${d.posts} post(s) no dia)` }))}
              rotuloX={rotulo}
            />
            <Barras
              titulo="Saíram do canal"
              cor="#f87171"
              dados={cres.map((d) => ({ x: d.dia, v: d.saidas, dica: `${diaCurto(d.dia)}: −${d.saidas} (${d.posts} post(s) no dia)` }))}
              rotuloX={rotulo}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <TabelaGrupos titulo="Por tipo de conteúdo" grupos={data.porTipo} nome={(g) => TIPO_LABEL[g] || g} />
            <TabelaGrupos titulo="Mídia repetida (fadiga)" grupos={data.fadiga} />
            <TabelaGrupos titulo="Tamanho do texto" grupos={data.porTexto} />
            <TabelaGrupos titulo="Link para o bot" grupos={data.porLink} />
          </div>

          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">
                Posts do período <span className="text-sm text-white/40">({data.totalPosts})</span>
              </h2>
              <div className="no-print flex items-center gap-2 text-xs text-white/50">
                Ordenar por
                <Select value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)} aria-label="Ordenar posts" className="!w-36">
                  <option value="starts">/start</option>
                  <option value="vendas">Vendas</option>
                  <option value="reacoes">Reações</option>
                  <option value="data">Mais recentes</option>
                </Select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-white/40">
                  <tr>
                    <th className="py-2 font-normal">Enviado</th>
                    <th className="py-2 font-normal">Post</th>
                    <th className="py-2 font-normal">Mídia</th>
                    <th className="py-2 text-right font-normal">Reações</th>
                    <th className="py-2 text-right font-normal">/start</th>
                    <th className="py-2 text-right font-normal">PIX</th>
                    <th className="py-2 text-right font-normal">Vendas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {posts.map((p) => (
                    <tr key={p.id} className="align-top">
                      <td className="whitespace-nowrap py-2 pr-2 text-xs text-white/60">
                        {dataHora(p.sentAt)}
                        <div className="text-[11px] text-white/35">{p.canal}</div>
                      </td>
                      <td className="max-w-[340px] py-2 pr-2 text-xs text-white/80">
                        <div className="line-clamp-2" title={p.texto}>
                          {p.texto || <span className="text-white/35">(sem texto)</span>}
                        </div>
                        {!p.temLink ? <span className="text-[11px] text-amber-300/80">sem link do bot</span> : null}
                      </td>
                      <td className="max-w-[200px] py-2 pr-2 text-xs">
                        <span className="text-white/50">{TIPO_LABEL[p.tipo] || p.tipo}</span>
                        {p.midias.length ? (
                          <div className="truncate text-white/70" title={p.midias.join(", ")}>
                            {p.midias.join(", ")}
                          </div>
                        ) : null}
                        {p.usoDaMidia && p.usoDaMidia > 1 ? (
                          <span className={`text-[11px] ${p.usoDaMidia >= 3 ? "text-amber-300" : "text-white/40"}`}>{p.usoDaMidia}ª vez usada</span>
                        ) : null}
                      </td>
                      <td className="py-2 text-right text-white/70">{data.temReacoes ? p.reacoes : "—"}</td>
                      <td className="py-2 text-right text-white">{p.starts}</td>
                      <td className="py-2 text-right text-white/70">{p.pix}</td>
                      <td className="py-2 text-right text-white/70">
                        {p.vendas}
                        {p.receitaCents ? <div className="text-[11px] text-white/40">{brl(p.receitaCents)}</div> : null}
                      </td>
                    </tr>
                  ))}
                  {!posts.length ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-xs text-white/40">
                        Nenhum post enviado no período
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>

          <p className="text-xs text-white/35">
            /start, PIX e vendas contam quem entrou no bot pelo link do post (t.me/bot?start=… — o painel troca o código pelo do post ao publicar).
            Views não aparecem: a API de bots do Telegram não informa visualizações de posts. Para histórico de envios e reenvio, veja{" "}
            <Link href="/channels" className="underline">
              Canais
            </Link>
            .
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-white/50">Carregando…</p>}>
      <InsightsCanais />
    </Suspense>
  );
}

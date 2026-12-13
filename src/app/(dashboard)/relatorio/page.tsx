"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { Delta, Kpi, brl, pctTxt } from "@/components/insights-ui";

type Vendas = {
  leadsNovos: number;
  pixGerados: number;
  pixPagos: number;
  taxaPagamentoPix: number | null;
  conversaoLeadVenda: number | null;
  receitaCents: number;
  ticketMedioCents: number;
  bloqueios: number;
};
type Canais = { postsEnviados: number; postsFalhados: number; starts: number; vendas: number; receitaCents: number; entradas: number; saidas: number };
type Relatorio = {
  periodo: { desde: string; ate: string };
  vendas: Vendas;
  vendasAnterior: Vendas | null;
  leadsNaCadencia: number;
  canais: Canais;
  canaisAnterior: Canais | null;
  etapasQueMaisVenderam: { stepId: string; bot: string; gatilho: string; texto: string; leads: number; pix: number; vendas: number; receitaCents: number; taxaVenda: number | null }[];
  melhoresPosts: { id: string; canal: string; sentAt: string; texto: string; midias: string[]; starts: number; vendas: number; reacoes: number; receitaCents: number }[];
  sacadas: { nivel: "bom" | "atencao" | "info"; texto: string }[];
  alertas: { nivel: "critico" | "atencao"; tipo: string; texto: string; link?: string }[];
  testesAB: {
    stepId: string;
    bot: string;
    gatilho: string;
    texto: string;
    desde?: string;
    veredito?: string;
    lider?: "A" | "B" | null;
    confiavel?: boolean;
    resultado?: Record<"A" | "B", { receberam: number; geraramPix: number; compraram: number; taxaCompra: number | null; taxaPix: number | null }>;
  }[];
};

const TZ = "America/Sao_Paulo";
const data = (iso: string, hora = false) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", ...(hora ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }) });
const GATILHO: Record<string, string> = {
  start: "no /start",
  apos_start: "após /start",
  sem_compra: "sem compra",
  apos_compra: "após compra",
  vencendo: "vencendo",
  vencido: "vencido",
};

export default function RelatorioPage() {
  const [dias, setDias] = useState("7");
  const [desde, setDesde] = useState("");
  const [ate, setAte] = useState("");
  const [r, setR] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [versao, setVersao] = useState(0);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (dias === "custom") {
      if (desde) q.set("desde", desde);
      if (ate) q.set("ate", ate);
    } else q.set("dias", dias);
    return q.toString();
  }, [dias, desde, ate]);

  useEffect(() => {
    if (dias === "custom" && !desde) return;
    let vivo = true;
    fetch(`/api/relatorio?${query}`)
      .then(async (res) => {
        const d = await res.json();
        if (!vivo) return;
        if (!res.ok) {
          setErro(d.error || "Erro ao carregar");
          setR(null);
        } else {
          setErro("");
          setR(d);
        }
      })
      .catch((e) => vivo && setErro(String(e)))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [query, dias, desde, versao]);

  const v = r?.vendas;
  const va = r?.vendasAnterior ?? undefined;
  const c = r?.canais;
  const ca = r?.canaisAnterior ?? undefined;

  return (
    <div>
      <style>{"@media print { aside, nav, .no-print { display: none !important; } main { padding: 0 !important; } }"}</style>
      <PageHeader title="Relatório" subtitle="Resumo do período e alertas do momento, da modelo selecionada no menu. Atualize ou imprima quando quiser." />

      <Card className="no-print mb-6 !p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label>Período</Label>
            <Select value={dias} onChange={(e) => setDias(e.target.value)} aria-label="Período">
              <option value="1">Últimas 24 h</option>
              <option value="7">Últimos 7 dias</option>
              <option value="15">Últimos 15 dias</option>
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
          <div className="flex items-end gap-2 lg:col-span-2 lg:col-start-4">
            <Button
              variant="secondary"
              onClick={() => {
                setCarregando(true);
                setVersao((x) => x + 1);
              }}
            >
              {carregando ? "Atualizando…" : "Atualizar"}
            </Button>
            <Button variant="secondary" onClick={() => window.print()} disabled={!r}>
              Imprimir / PDF
            </Button>
          </div>
        </div>
      </Card>

      {erro ? <p className="mb-4 text-sm text-red-300">{erro}</p> : null}
      {carregando && !r ? <p className="text-sm text-white/50">Montando o relatório…</p> : null}

      {r && v && c ? (
        <div className="space-y-6">
          <p className="text-xs text-white/40">
            {data(r.periodo.desde, true)} até {data(r.periodo.ate, true)} · comparado com o mesmo intervalo logo antes
          </p>

          <Card>
            <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em] text-white">Alertas agora</h2>
            {!r.alertas.length ? (
              <p className="text-sm text-accent">Nada pedindo atenção: cofres ok, canais com post agendado, PIX e /start dentro do normal.</p>
            ) : (
              <ul className="space-y-2">
                {r.alertas.map((a) => (
                  <li key={a.texto} className="flex items-start gap-2 text-sm">
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${
                        a.nivel === "critico" ? "border-red-400/40 text-red-300" : "border-amber-400/40 text-amber-300"
                      }`}
                    >
                      !
                    </span>
                    <span className="text-white/85">
                      {a.texto}
                      {a.link ? (
                        <Link href={a.link} className="no-print ml-2 text-xs text-white/50 underline hover:text-white">
                          abrir
                        </Link>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi label="Receita" value={brl(v.receitaCents)} sub={<Delta atual={v.receitaCents} anterior={va?.receitaCents} />} />
            <Kpi label="Vendas" value={v.pixPagos} sub={<Delta atual={v.pixPagos} anterior={va?.pixPagos} />} />
            <Kpi label="PIX gerados" value={v.pixGerados} sub={<span className="text-xs text-white/50">{pctTxt(v.taxaPagamentoPix)} pagos</span>} />
            <Kpi label="Leads novos" value={v.leadsNovos} sub={<Delta atual={v.leadsNovos} anterior={va?.leadsNovos} />} />
            <Kpi label="Conversão" value={pctTxt(v.conversaoLeadVenda)} sub={<span className="text-xs text-white/50">lead → venda</span>} />
            <Kpi label="Bloqueios" value={v.bloqueios} sub={<Delta atual={v.bloqueios} anterior={va?.bloqueios} inverso />} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Etapas que mais venderam</h2>
                <Link href="/fluxo-insights" className="no-print text-xs text-white/50 underline hover:text-white">
                  insights do fluxo
                </Link>
              </div>
              {!r.etapasQueMaisVenderam.length ? (
                <p className="text-sm text-white/50">Nenhuma etapa gerou PIX no período.</p>
              ) : (
                <ol className="space-y-3">
                  {r.etapasQueMaisVenderam.map((e, i) => (
                    <li key={e.stepId} className="text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-white">
                          <span className="text-white/40">{i + 1}.</span> {e.bot} · {GATILHO[e.gatilho] || e.gatilho}
                        </span>
                        <span className="shrink-0 text-xs text-white/60">
                          {e.vendas} venda(s) · {e.pix} PIX{e.receitaCents ? ` · ${brl(e.receitaCents)}` : ""}
                        </span>
                      </div>
                      <div className="line-clamp-2 text-xs text-white/50">{e.texto}</div>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-3 text-xs text-white/40">{r.leadsNaCadencia} leads ainda recebendo a cadência.</p>
            </Card>

            <Card>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Canais</h2>
                <Link href="/channels/insights" className="no-print text-xs text-white/50 underline hover:text-white">
                  insights de canais
                </Link>
              </div>
              <div className="mb-3 grid grid-cols-4 gap-2 text-center">
                {[
                  ["Posts", c.postsEnviados, ca?.postsEnviados],
                  ["/start", c.starts, ca?.starts],
                  ["Vendas", c.vendas, ca?.vendas],
                  ["Membros", c.entradas - c.saidas, undefined],
                ].map(([l, val, ant]) => (
                  <div key={l as string} className="rounded-lg bg-white/5 p-2">
                    <div className="text-[10px] uppercase text-white/40">{l}</div>
                    <div className="text-lg text-white">{l === "Membros" && (val as number) > 0 ? `+${val}` : val}</div>
                    {ant !== undefined ? <Delta atual={val as number} anterior={ant as number} /> : <span className="text-[11px] text-white/40">+{c.entradas}/−{c.saidas}</span>}
                  </div>
                ))}
              </div>
              <h3 className="mb-2 text-sm text-white/70">Melhores posts</h3>
              {!r.melhoresPosts.length ? (
                <p className="text-sm text-white/50">Nenhum post trouxe /start, venda ou reação no período.</p>
              ) : (
                <ul className="space-y-2">
                  {r.melhoresPosts.map((p) => (
                    <li key={p.id} className="text-sm">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-white">{p.canal}</span>
                        <span className="shrink-0 text-xs text-white/60">
                          {p.starts} /start · {p.vendas} venda(s){p.reacoes ? ` · ${p.reacoes} reações` : ""}
                        </span>
                      </div>
                      <div className="truncate text-xs text-white/50">
                        {data(p.sentAt, true)} · {p.midias.join(", ") || "sem mídia"} · {p.texto}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {r.testesAB?.length ? (
            <Card>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Testes A/B rodando</h2>
                <Link href="/bots" className="no-print text-xs text-white/50 underline hover:text-white">
                  abrir no editor de Cadência
                </Link>
              </div>
              <ul className="space-y-3">
                {r.testesAB.map((t) => (
                  <li key={t.stepId} className="text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-white">
                        {t.bot} · {GATILHO[t.gatilho] || t.gatilho}
                        <span className="ml-2 text-xs text-white/40">{t.texto}</span>
                      </span>
                      {t.resultado ? (
                        <span className="text-xs text-white/60">
                          A: {t.resultado.A.compraram}/{t.resultado.A.receberam} compraram · B: {t.resultado.B.compraram}/{t.resultado.B.receberam}
                        </span>
                      ) : null}
                    </div>
                    {t.veredito ? <div className={`text-xs ${t.confiavel ? "text-accent" : "text-white/50"}`}>{t.veredito}</div> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {r.sacadas.length ? (
            <Card>
              <h2 className="mb-3 text-[15px] font-medium tracking-[-0.01em] text-white">Sacadas</h2>
              <ul className="list-disc space-y-1 pl-5 text-sm text-white/80">
                {r.sacadas.map((s) => (
                  <li key={s.texto}>{s.texto}</li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

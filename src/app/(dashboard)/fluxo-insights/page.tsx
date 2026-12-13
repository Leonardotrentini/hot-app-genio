"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, Input, Label, PageHeader, Select } from "@/components/ui";

type Resumo = {
  leadsNovos: number;
  starts: number;
  pixGerados: number;
  pixPagos: number;
  pixExpirados: number;
  taxaPagamentoPix: number | null;
  conversaoLeadVenda: number | null;
  receitaCents: number;
  ticketMedioCents: number;
  bloqueios: number;
  orderBumpPct: number | null;
  minutosAtePagarMediana: number | null;
};
type Etapa = {
  stepId: string;
  botId: string;
  bot: string;
  gatilho: string;
  atrasoMinutos: number;
  texto: string;
  temMidia: boolean;
  temPlanos: boolean;
  ativa: boolean;
  enviados: number;
  leads: number;
  falhas: number;
  pix: number;
  vendas: number;
  receitaCents: number;
  bloqueios: number;
  aguardando: number;
  taxaPix: number | null;
  taxaVenda: number | null;
  taxaBloqueio: number | null;
};
type Origem = { origem: string; nome: string; starts: number; pix: number; vendas: number; receitaCents: number; conversao: number | null };
type Insights = {
  periodo: { desde: string; ate: string };
  bots: { id: string; nome: string }[];
  resumo: Resumo;
  resumoAnterior: Resumo | null;
  etapas: Etapa[];
  semEtapa: { pix: number; vendas: number; receitaCents: number; bloqueios: number };
  leadsNaCadencia: number;
  serie: { dias: { dia: string; pix: number; vendas: number; receitaCents: number }[]; horas: { hora: number; starts: number; vendas: number }[] };
  origens: Origem[];
};
type BotOpt = { id: string; name: string; username: string | null };

const GATILHO_LABEL: Record<string, string> = {
  start: "No /start",
  apos_start: "Depois do /start",
  sem_compra: "Sem compra",
  apos_compra: "Depois da compra",
  vencendo: "Acesso vencendo",
  vencido: "Acesso vencido",
};
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pctTxt = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR")}%`);
function atrasoTxt(min: number) {
  if (min === 0) return "na hora";
  if (min % 1440 === 0) return `${min / 1440} d`;
  if (min % 60 === 0) return `${min / 60} h`;
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}
const minTxt = (m: number | null) => (m == null ? "—" : m < 60 ? `${m} min` : `${Math.round(m / 6) / 10} h`);

// ───────────────────────── peças visuais ─────────────────────────

function Delta({ atual, anterior, inverso = false }: { atual: number; anterior: number | undefined; inverso?: boolean }) {
  if (anterior == null) return null;
  if (anterior === 0) return atual > 0 ? <span className="text-xs text-white/40">novo no período</span> : null;
  const d = Math.round(((atual - anterior) / anterior) * 100);
  if (d === 0) return <span className="text-xs text-white/40">= período anterior</span>;
  const bom = inverso ? d < 0 : d > 0;
  return (
    <span className={`text-xs ${bom ? "text-[#9dff14]" : "text-red-300"}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d)}% vs. anterior
    </span>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string | number; sub?: React.ReactNode }) {
  return (
    <Card className="!p-4">
      <div className="text-[11px] uppercase tracking-wide text-white/50">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-white">{value}</div>
      <div className="mt-1 min-h-4">{sub}</div>
    </Card>
  );
}

/** Barras de uma série só (uma cor, sem legenda), tooltip no hover, rótulo só no máximo. */
function Barras({
  titulo,
  dados,
  formato = (v) => String(v),
  rotuloX,
  cor = "#9dff14",
}: {
  titulo: string;
  dados: { x: string; v: number; dica: string }[];
  formato?: (v: number) => string;
  rotuloX: (i: number) => string | null;
  cor?: string;
}) {
  const max = Math.max(1, ...dados.map((d) => d.v));
  const total = dados.reduce((a, d) => a + d.v, 0);
  const iMax = dados.findIndex((d) => d.v === max && d.v > 0);
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-medium text-white">{titulo}</h3>
        <span className="text-xs text-white/40">total {formato(total)}</span>
      </div>
      {total === 0 ? (
        <p className="py-10 text-center text-xs text-white/40">Sem movimento no período</p>
      ) : (
        <div className="relative">
          <div className="flex h-36 items-end gap-[2px] border-b border-white/10">
            {dados.map((d, i) => (
              <div key={d.x} className="group relative flex h-full flex-1 items-end" aria-label={d.dica}>
                <div
                  className="w-full rounded-t-[4px] transition-opacity group-hover:opacity-80"
                  style={{ height: d.v ? `${Math.max(3, (d.v / max) * 100)}%` : 0, background: cor }}
                />
                {i === iMax ? (
                  <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[10px] text-white/70">{formato(d.v)}</span>
                ) : null}
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-white/10 bg-[#0b1220] px-2 py-1 text-[11px] text-white shadow-lg group-hover:block">
                  {d.dica}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-[2px]">
            {dados.map((d, i) => (
              <div key={d.x} className="flex-1 text-center text-[10px] text-white/40">
                {rotuloX(i) ?? ""}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Barra horizontal fina dentro da tabela (proporção do maior valor da coluna). */
function MiniBar({ v, max, cor = "#9dff14" }: { v: number; max: number; cor?: string }) {
  return (
    <div className="mt-1 h-1 w-full rounded bg-white/5">
      <div className="h-1 rounded" style={{ width: `${max ? (v / max) * 100 : 0}%`, background: cor }} />
    </div>
  );
}

// ───────────────────────── sacadas (regras fixas) ─────────────────────────

function sacadas(d: Insights): string[] {
  const out: string[] = [];
  const r = d.resumo;
  const comEnvio = d.etapas.filter((e) => e.leads > 0);

  const topPix = [...comEnvio].sort((a, b) => b.pix + b.vendas * 3 - (a.pix + a.vendas * 3))[0];
  if (topPix && (topPix.pix || topPix.vendas))
    out.push(
      `A etapa que mais converte é "${topPix.texto.slice(0, 60) || "(sem texto)"}" (${GATILHO_LABEL[topPix.gatilho]}, ${atrasoTxt(topPix.atrasoMinutos)}, ${topPix.bot}): ${topPix.pix} PIX e ${topPix.vendas} venda(s) de ${topPix.leads} leads.`,
    );

  // maior queda entre etapas seguidas do mesmo bot/gatilho
  let pior: { de: Etapa; para: Etapa; queda: number } | null = null;
  for (let i = 1; i < comEnvio.length; i++) {
    const a = comEnvio[i - 1];
    const b = comEnvio[i];
    if (a.botId !== b.botId || a.gatilho !== b.gatilho || a.leads < 10) continue;
    const queda = (a.leads - b.leads) / a.leads;
    if (!pior || queda > pior.queda) pior = { de: a, para: b, queda };
  }
  if (pior && pior.queda >= 0.15)
    out.push(
      `Maior perda de leads: de ${pior.de.leads} para ${pior.para.leads} (−${Math.round(pior.queda * 100)}%) entre as etapas de ${atrasoTxt(pior.de.atrasoMinutos)} e ${atrasoTxt(pior.para.atrasoMinutos)} (${GATILHO_LABEL[pior.de.gatilho]}, ${pior.de.bot}). Parte é quem comprou ou bloqueou; o resto saiu da cadência — reveja a etapa de ${atrasoTxt(pior.de.atrasoMinutos)}.`,
    );

  const bloq = [...comEnvio].filter((e) => e.leads >= 10).sort((a, b) => (b.taxaBloqueio || 0) - (a.taxaBloqueio || 0))[0];
  if (bloq && (bloq.taxaBloqueio || 0) >= 5)
    out.push(`A etapa de ${atrasoTxt(bloq.atrasoMinutos)} (${GATILHO_LABEL[bloq.gatilho]}, ${bloq.bot}) fez ${pctTxt(bloq.taxaBloqueio)} dos leads bloquearem o bot. Mensagem insistente demais?`);

  if (r.pixGerados >= 5 && (r.taxaPagamentoPix || 0) < 40)
    out.push(
      `Só ${pctTxt(r.taxaPagamentoPix)} dos PIX gerados foram pagos (${r.pixPagos} de ${r.pixGerados}). Vale reforçar a recuperação de PIX (lembrete em 5–10 min e oferta com desconto antes de expirar).`,
    );

  const horas = d.serie.horas;
  const totStarts = horas.reduce((a, h) => a + h.starts, 0);
  if (totStarts >= 20) {
    const janela = horas.map((h, i) => ({ i, n: h.starts + (horas[(i + 1) % 24]?.starts || 0) + (horas[(i + 2) % 24]?.starts || 0) }));
    const best = janela.sort((a, b) => b.n - a.n)[0];
    out.push(
      `${Math.round((best.n / totStarts) * 100)}% dos /start acontecem entre ${best.i}h e ${(best.i + 3) % 24}h. É a melhor janela para posts e disparos.`,
    );
  }

  const parados = d.etapas.filter((e) => e.aguardando > 0).sort((a, b) => b.aguardando - a.aguardando)[0];
  if (parados)
    out.push(`${d.leadsNaCadencia} leads estão no meio da cadência agora; o maior grupo (${parados.aguardando}) espera a etapa de ${atrasoTxt(parados.atrasoMinutos)} (${GATILHO_LABEL[parados.gatilho]}, ${parados.bot}).`);

  if (d.semEtapa.pix + d.semEtapa.vendas > 0)
    out.push(
      `${d.semEtapa.pix} PIX e ${d.semEtapa.vendas} venda(s) vieram de leads que ainda não tinham recebido nenhuma etapa: compraram direto pelo /start ou pelos botões de planos.`,
    );
  return out;
}

// ───────────────────────── página ─────────────────────────

function InsightsFluxo() {
  const params = useSearchParams();
  const [bots, setBots] = useState<BotOpt[]>([]);
  const [botId, setBotId] = useState(params.get("botId") || "");
  const [dias, setDias] = useState(params.get("dias") || "30");
  const [desde, setDesde] = useState("");
  const [ate, setAte] = useState("");
  const [gatilho, setGatilho] = useState("");
  const [soComEnvio, setSoComEnvio] = useState(true);
  const [data, setData] = useState<Insights | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    fetch("/api/bots")
      .then((r) => r.json())
      .then((b) => setBots(Array.isArray(b) ? b : []));
  }, []);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (botId) q.set("botId", botId);
    if (dias === "custom") {
      if (desde) q.set("desde", desde);
      if (ate) q.set("ate", ate);
    } else q.set("dias", dias);
    if (gatilho) q.set("gatilho", gatilho);
    return q.toString();
  }, [botId, dias, desde, ate, gatilho]);

  useEffect(() => {
    if (dias === "custom" && !desde) return;
    let vivo = true;
    fetch(`/api/flow-insights?${query}`)
      .then(async (r) => {
        const d = await r.json();
        if (!vivo) return;
        if (!r.ok) {
          setErro(d.error || "Erro ao carregar");
          setData(null);
        } else {
          setErro("");
          setData(d);
        }
      })
      .catch((e) => vivo && setErro(String(e)))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [query, dias, desde]);

  const grupos = useMemo(() => {
    if (!data) return [];
    const g = new Map<string, { bot: string; gatilho: string; etapas: Etapa[] }>();
    for (const e of data.etapas) {
      if (soComEnvio && !e.enviados && !e.aguardando && !e.pix && !e.vendas) continue;
      const k = `${e.botId}|${e.gatilho}`;
      (g.get(k) ?? g.set(k, { bot: e.bot, gatilho: e.gatilho, etapas: [] }).get(k)!).etapas.push(e);
    }
    return [...g.values()];
  }, [data, soComEnvio]);

  const r = data?.resumo;
  const a = data?.resumoAnterior ?? undefined;
  const nDias = data?.serie.dias.length || 0;

  return (
    <div>
      <PageHeader
        title="Insights do fluxo"
        subtitle="Quantos leads cada etapa da cadência alcança, onde eles param, o que gera PIX e o que vende. Usa o filtro de modelo do menu."
      />

      <Card className="mb-6 !p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <Label>Bot</Label>
            <Select value={botId} onChange={(e) => setBotId(e.target.value)} aria-label="Bot">
              <option value="">Todos os bots</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.username ? `@${b.username}` : b.name}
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
          <div>
            <Label>Gatilho</Label>
            <Select value={gatilho} onChange={(e) => setGatilho(e.target.value)} aria-label="Gatilho">
              <option value="">Todos</option>
              {Object.entries(GATILHO_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      {erro ? <p className="mb-4 text-sm text-red-300">{erro}</p> : null}
      {carregando && !data ? <p className="text-white/50">Carregando...</p> : null}

      {data && r ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Receita" value={brl(r.receitaCents)} sub={<Delta atual={r.receitaCents} anterior={a?.receitaCents} />} />
            <Kpi label="Vendas" value={r.pixPagos} sub={<Delta atual={r.pixPagos} anterior={a?.pixPagos} />} />
            <Kpi
              label="PIX gerados → pagos"
              value={`${r.pixGerados} → ${r.pixPagos}`}
              sub={<span className="text-xs text-white/50">{pctTxt(r.taxaPagamentoPix)} pagos · {r.pixExpirados} expirados</span>}
            />
            <Kpi label="Leads novos" value={r.leadsNovos} sub={<Delta atual={r.leadsNovos} anterior={a?.leadsNovos} />} />
            <Kpi label="Conversão lead → venda" value={pctTxt(r.conversaoLeadVenda)} sub={<span className="text-xs text-white/50">ticket médio {brl(r.ticketMedioCents)}</span>} />
            <Kpi label="Tempo até pagar (mediana)" value={minTxt(r.minutosAtePagarMediana)} />
            <Kpi label="Order bump" value={pctTxt(r.orderBumpPct)} sub={<span className="text-xs text-white/50">das vendas principais</span>} />
            <Kpi label="Bloquearam o bot" value={r.bloqueios} sub={<Delta atual={r.bloqueios} anterior={a?.bloqueios} inverso />} />
          </div>

          {(() => {
            const s = sacadas(data);
            return s.length ? (
              <Card className="mt-6">
                <h2 className="mb-2 font-medium text-white">Sacadas do período</h2>
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-white/80">
                  {s.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </Card>
            ) : null;
          })()}

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <Barras
              titulo="PIX gerados por dia"
              dados={data.serie.dias.map((d) => ({ x: d.dia, v: d.pix, dica: `${d.dia.split("-").reverse().join("/")}: ${d.pix} PIX` }))}
              rotuloX={(i) => (i === 0 || i === nDias - 1 || (nDias > 10 && i % Math.ceil(nDias / 6) === 0) ? data.serie.dias[i].dia.slice(8) + "/" + data.serie.dias[i].dia.slice(5, 7) : null)}
            />
            <Barras
              titulo="Receita por dia"
              dados={data.serie.dias.map((d) => ({
                x: d.dia,
                v: d.receitaCents,
                dica: `${d.dia.split("-").reverse().join("/")}: ${brl(d.receitaCents)} (${d.vendas} venda${d.vendas === 1 ? "" : "s"})`,
              }))}
              formato={brl}
              rotuloX={(i) => (i === 0 || i === nDias - 1 || (nDias > 10 && i % Math.ceil(nDias / 6) === 0) ? data.serie.dias[i].dia.slice(8) + "/" + data.serie.dias[i].dia.slice(5, 7) : null)}
            />
            <Barras
              titulo="/start por hora do dia (Brasília)"
              dados={data.serie.horas.map((h) => ({ x: String(h.hora), v: h.starts, dica: `${h.hora}h: ${h.starts} /start` }))}
              rotuloX={(i) => (i % 3 === 0 ? `${i}h` : null)}
            />
            <Barras
              titulo="Vendas por hora do dia (Brasília)"
              dados={data.serie.horas.map((h) => ({ x: String(h.hora), v: h.vendas, dica: `${h.hora}h: ${h.vendas} venda(s)` }))}
              rotuloX={(i) => (i % 3 === 0 ? `${i}h` : null)}
            />
          </div>

          <div className="mb-3 mt-8 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-white">Funil por etapa</h2>
              <p className="text-xs text-white/50">
                Recebeu = leads únicos que receberam a etapa no período. PIX, vendas e bloqueios contam para a última etapa recebida antes deles.
                Aguardando = leads cuja próxima etapa é esta.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-white/70">
              <input type="checkbox" checked={soComEnvio} onChange={(e) => setSoComEnvio(e.target.checked)} />
              Só etapas com movimento
            </label>
          </div>

          {grupos.length === 0 ? (
            <Card>
              <p className="text-sm text-white/60">Nenhuma etapa com movimento no período.</p>
            </Card>
          ) : null}

          <div className="space-y-4">
            {grupos.map((g) => {
              const maxLeads = Math.max(1, ...g.etapas.map((e) => e.leads));
              const topVenda = Math.max(0, ...g.etapas.map((e) => e.pix + e.vendas * 3));
              return (
                <Card key={`${g.bot}|${g.gatilho}`} className="overflow-x-auto !p-0">
                  <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
                    <div className="text-sm font-medium text-white">
                      {g.bot} · {GATILHO_LABEL[g.gatilho] || g.gatilho}
                    </div>
                    <div className="text-xs text-white/40">{g.etapas.length} etapa(s)</div>
                  </div>
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-wide text-white/40">
                      <tr>
                        <th className="px-4 py-2 font-normal">Quando</th>
                        <th className="px-2 py-2 font-normal">Mensagem</th>
                        <th className="w-32 px-2 py-2 text-right font-normal">Recebeu</th>
                        <th className="px-2 py-2 text-right font-normal">Aguardando</th>
                        <th className="px-2 py-2 text-right font-normal">PIX</th>
                        <th className="px-2 py-2 text-right font-normal">Vendas</th>
                        <th className="px-2 py-2 text-right font-normal">Receita</th>
                        <th className="px-4 py-2 text-right font-normal">Bloqueios</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {g.etapas.map((e) => {
                        const destaque = topVenda > 0 && e.pix + e.vendas * 3 === topVenda;
                        return (
                          <tr key={e.stepId} className={`${e.ativa ? "" : "opacity-50"} ${destaque ? "bg-[#9dff14]/5" : ""}`}>
                            <td className="whitespace-nowrap px-4 py-2 text-white/70">{atrasoTxt(e.atrasoMinutos)}</td>
                            <td className="max-w-[340px] px-2 py-2">
                              <div className="truncate text-white/90" title={e.texto}>
                                {destaque ? "★ " : ""}
                                {e.texto || "(sem texto)"}
                              </div>
                              <div className="text-[11px] text-white/40">
                                {[e.temMidia ? "mídia" : "", e.temPlanos ? "planos" : "", e.ativa ? "" : "inativa/removida", e.falhas ? `${e.falhas} falha(s)` : ""]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right text-white">
                              {e.leads}
                              <MiniBar v={e.leads} max={maxLeads} />
                            </td>
                            <td className="px-2 py-2 text-right text-white/70">{e.aguardando || "—"}</td>
                            <td className="px-2 py-2 text-right text-white">
                              {e.pix || "—"}
                              {e.pix ? <div className="text-[10px] text-white/40">{pctTxt(e.taxaPix)}</div> : null}
                            </td>
                            <td className="px-2 py-2 text-right text-white">
                              {e.vendas || "—"}
                              {e.vendas ? <div className="text-[10px] text-white/40">{pctTxt(e.taxaVenda)}</div> : null}
                            </td>
                            <td className="px-2 py-2 text-right text-white/80">{e.receitaCents ? brl(e.receitaCents) : "—"}</td>
                            <td className={`px-4 py-2 text-right ${(e.taxaBloqueio || 0) >= 5 ? "text-red-300" : "text-white/70"}`}>
                              {e.bloqueios || "—"}
                              {e.bloqueios ? <div className="text-[10px] opacity-70">{pctTxt(e.taxaBloqueio)}</div> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </Card>
              );
            })}
          </div>

          {data.semEtapa.pix || data.semEtapa.vendas || data.semEtapa.bloqueios ? (
            <p className="mt-3 text-xs text-white/50">
              Antes de qualquer etapa (compra direta pelo /start ou pelos planos): {data.semEtapa.pix} PIX, {data.semEtapa.vendas} venda(s),{" "}
              {brl(data.semEtapa.receitaCents)}, {data.semEtapa.bloqueios} bloqueio(s).
            </p>
          ) : null}

          <h2 className="mb-1 mt-8 text-lg font-semibold text-white">De onde vêm os leads</h2>
          <p className="mb-3 text-xs text-white/50">
            Pelo código do link do /start. Posts de canal ganham código próprio automaticamente; leads antigos aparecem como &quot;Direto&quot;.
          </p>
          <Card className="overflow-x-auto !p-0">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-white/40">
                <tr>
                  <th className="px-4 py-2 font-normal">Origem</th>
                  <th className="px-2 py-2 text-right font-normal">/start</th>
                  <th className="px-2 py-2 text-right font-normal">PIX</th>
                  <th className="px-2 py-2 text-right font-normal">Vendas</th>
                  <th className="px-2 py-2 text-right font-normal">Conversão</th>
                  <th className="px-4 py-2 text-right font-normal">Receita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.origens.map((o) => (
                  <tr key={o.origem}>
                    <td className="px-4 py-2 text-white/90">{o.nome}</td>
                    <td className="px-2 py-2 text-right text-white">{o.starts}</td>
                    <td className="px-2 py-2 text-right text-white">{o.pix}</td>
                    <td className="px-2 py-2 text-right text-white">{o.vendas}</td>
                    <td className="px-2 py-2 text-right text-white/70">{pctTxt(o.conversao)}</td>
                    <td className="px-4 py-2 text-right text-white/80">{brl(o.receitaCents)}</td>
                  </tr>
                ))}
                {data.origens.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-4 text-center text-xs text-white/40">
                      Nenhum /start no período
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </Card>
        </>
      ) : null}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-white/50">Carregando...</p>}>
      <InsightsFluxo />
    </Suspense>
  );
}

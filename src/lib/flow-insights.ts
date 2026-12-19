/**
 * Insights do fluxo (Etapa 4): funil por etapa, leads parados, etapa que vende e resumo do período.
 *
 * Atribuição: PIX gerado, PIX pago e bloqueio contam para a ÚLTIMA etapa que o lead recebeu antes do
 * evento (no mesmo bot). Eventos ao vivo já gravam stepId; os do backfill são atribuídos na consulta.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { GATILHOS, FLOW_TYPE } from "./flow-steps";
import { postIdFromOrigem } from "./events";

const TZ = "America/Sao_Paulo";
const DIA = 86400_000;

export type Periodo = { desde: Date; ate: Date };

/** Período: desde/ate (ISO ou YYYY-MM-DD em Brasília) ou últimos N dias. Limite 366 dias. */
export function resolverPeriodo(q: { desde?: string | null; ate?: string | null; dias?: number | string | null }): Periodo {
  const parse = (s: string, fimDoDia: boolean) => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${fimDoDia ? "23:59:59.999" : "00:00:00"}-03:00`) : new Date(s);
    if (Number.isNaN(d.getTime())) throw new Error(`Data inválida: ${s}`);
    return d;
  };
  const ate = q.ate ? parse(q.ate, true) : new Date();
  let desde: Date;
  if (q.desde) desde = parse(q.desde, false);
  else desde = new Date(ate.getTime() - Math.max(1, Math.min(Number(q.dias) || 30, 366)) * DIA);
  if (desde >= ate) throw new Error("O início do período precisa ser antes do fim");
  if (ate.getTime() - desde.getTime() > 366 * DIA) throw new Error("Período máximo: 366 dias");
  return { desde, ate };
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

type StepAgg = { enviados: number; leads: number; falhas: number; pix: number; vendas: number; receitaCents: number; bloqueios: number };
const vazio = (): StepAgg => ({ enviados: 0, leads: 0, falhas: 0, pix: 0, vendas: 0, receitaCents: 0, bloqueios: 0 });

async function porEtapa(botIds: string[], p: Periodo) {
  const ids = Prisma.join(botIds);
  const envios = await prisma.$queryRaw<{ stepId: string; tipo: string; n: number; u: number }[]>`
    SELECT "stepId", tipo, count(*)::int AS n, count(DISTINCT "telegramUserId")::int AS u
    FROM events
    WHERE "botId" IN (${ids}) AND tipo IN ('flow_enviado', 'flow_falhou') AND "stepId" IS NOT NULL
      AND "createdAt" >= ${p.desde} AND "createdAt" < ${p.ate}
    GROUP BY 1, 2`;
  const resultados = await prisma.$queryRaw<{ stepId: string | null; tipo: string; n: number; v: number }[]>`
    SELECT COALESCE(e."stepId", l."stepId") AS "stepId", e.tipo, count(*)::int AS n, COALESCE(sum(e."valorCents"), 0)::int AS v
    FROM events e
    LEFT JOIN LATERAL (
      SELECT f."stepId" FROM events f
      WHERE f."botId" = e."botId" AND f."telegramUserId" = e."telegramUserId"
        AND f.tipo = 'flow_enviado' AND f."createdAt" <= e."createdAt"
      ORDER BY f."createdAt" DESC LIMIT 1
    ) l ON e."stepId" IS NULL
    WHERE e."botId" IN (${ids}) AND e.tipo IN ('pix_gerado', 'pix_pago', 'bloqueou_bot')
      AND e."createdAt" >= ${p.desde} AND e."createdAt" < ${p.ate}
    GROUP BY 1, 2`;

  const agg = new Map<string, StepAgg>();
  const get = (id: string) => agg.get(id) ?? (agg.set(id, vazio()), agg.get(id)!);
  for (const r of envios) {
    const a = get(r.stepId);
    if (r.tipo === "flow_enviado") {
      a.enviados += r.n;
      a.leads += r.u;
    } else a.falhas += r.n;
  }
  const semEtapa = vazio();
  for (const r of resultados) {
    const a = r.stepId ? get(r.stepId) : semEtapa;
    if (r.tipo === "pix_gerado") a.pix += r.n;
    else if (r.tipo === "pix_pago") {
      a.vendas += r.n;
      a.receitaCents += r.v;
    } else a.bloqueios += r.n;
  }
  return { agg, semEtapa };
}

async function leadsParados(botIds: string[]) {
  const pend = await prisma.followUp.findMany({
    where: { botId: { in: botIds }, type: FLOW_TYPE, status: "pending" },
    select: { payloadJson: true, telegramUserId: true },
  });
  const porStep = new Map<string, Set<string>>();
  for (const f of pend) {
    let p: { stepId?: string; teste?: boolean } = {};
    try {
      p = JSON.parse(f.payloadJson || "{}");
    } catch {
      continue;
    }
    if (!p.stepId || p.teste) continue;
    (porStep.get(p.stepId) ?? porStep.set(p.stepId, new Set()).get(p.stepId)!).add(f.telegramUserId);
  }
  // cada lead conta só na PRÓXIMA etapa que vai receber
  return { porStep, total: new Set(pend.map((f) => f.telegramUserId)).size };
}

async function resumoPedidos(botIds: string[], p: Periodo) {
  const where = { botId: { in: botIds } };
  const [gerados, pagos, expirados, porTipo, tempos, leadsNovos, starts, bloqueios] = await Promise.all([
    prisma.order.count({ where: { ...where, createdAt: { gte: p.desde, lt: p.ate } } }),
    prisma.order.aggregate({ where: { ...where, status: "paid", paidAt: { gte: p.desde, lt: p.ate } }, _sum: { amountCents: true }, _count: true }),
    prisma.order.count({ where: { ...where, status: "expired", createdAt: { gte: p.desde, lt: p.ate } } }),
    prisma.order.groupBy({
      by: ["type"],
      where: { ...where, status: "paid", paidAt: { gte: p.desde, lt: p.ate } },
      _sum: { amountCents: true },
      _count: true,
    }),
    prisma.order.findMany({
      where: { ...where, status: "paid", paidAt: { gte: p.desde, lt: p.ate } },
      select: { createdAt: true, paidAt: true },
    }),
    prisma.lead.count({ where: { ...where, createdAt: { gte: p.desde, lt: p.ate } } }),
    prisma.event.count({ where: { ...where, tipo: "start", createdAt: { gte: p.desde, lt: p.ate } } }),
    prisma.event.count({ where: { ...where, tipo: "bloqueou_bot", createdAt: { gte: p.desde, lt: p.ate } } }),
  ]);
  const vendas = pagos._count;
  const receitaCents = pagos._sum.amountCents || 0;
  const mins = tempos.map((o) => (o.paidAt!.getTime() - o.createdAt.getTime()) / 60000).sort((a, b) => a - b);
  const tipo = (t: string) => porTipo.find((x) => x.type === t);
  // order bump: % das vendas principais que levaram o bump junto
  const bump = tipo("order_bump")?._count || 0;
  const principal = tipo("principal")?._count || 0;
  return {
    leadsNovos,
    starts,
    pixGerados: gerados,
    pixPagos: vendas,
    pixExpirados: expirados,
    taxaPagamentoPix: pct(vendas, gerados),
    conversaoLeadVenda: pct(vendas, leadsNovos),
    receitaCents,
    ticketMedioCents: vendas ? Math.round(receitaCents / vendas) : 0,
    bloqueios,
    orderBumpPct: pct(bump, bump + principal),
    receitaPorTipo: Object.fromEntries(porTipo.map((t) => [t.type, { vendas: t._count, receitaCents: t._sum.amountCents || 0 }])),
    minutosAtePagarMediana: mins.length ? Math.round(mins[Math.floor(mins.length / 2)]) : null,
  };
}

async function series(botIds: string[], p: Periodo) {
  const ids = Prisma.join(botIds);
  const dia = await prisma.$queryRaw<{ dia: string; pix: number; vendas: number; receita: number }[]>`
    WITH o AS (
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS dia, 1 AS pix, 0 AS venda, 0 AS valor
      FROM "Order" WHERE "botId" IN (${ids}) AND "createdAt" >= ${p.desde} AND "createdAt" < ${p.ate}
      UNION ALL
      SELECT to_char(("paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}, 'YYYY-MM-DD'), 0, 1, "amountCents"
      FROM "Order" WHERE "botId" IN (${ids}) AND status = 'paid' AND "paidAt" >= ${p.desde} AND "paidAt" < ${p.ate}
    )
    SELECT dia, sum(pix)::int AS pix, sum(venda)::int AS vendas, sum(valor)::int AS receita FROM o GROUP BY dia ORDER BY dia`;
  const hora = await prisma.$queryRaw<{ h: number; starts: number; vendas: number }[]>`
    WITH x AS (
      SELECT extract(hour FROM ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})::int AS h, 1 AS s, 0 AS v
      FROM events WHERE "botId" IN (${ids}) AND tipo = 'start' AND "createdAt" >= ${p.desde} AND "createdAt" < ${p.ate}
      UNION ALL
      SELECT extract(hour FROM ("paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})::int, 0, 1
      FROM "Order" WHERE "botId" IN (${ids}) AND status = 'paid' AND "paidAt" >= ${p.desde} AND "paidAt" < ${p.ate}
    )
    SELECT h, sum(s)::int AS starts, sum(v)::int AS vendas FROM x GROUP BY h ORDER BY h`;

  // preenche dias/horas sem movimento
  const dias: { dia: string; pix: number; vendas: number; receitaCents: number }[] = [];
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const byDia = new Map(dia.map((d) => [d.dia, d]));
  for (let t = p.desde.getTime(), seen = new Set<string>(); t < p.ate.getTime() + DIA; t += DIA) {
    const k = fmt.format(new Date(Math.min(t, p.ate.getTime() - 1)));
    if (seen.has(k)) continue;
    seen.add(k);
    const d = byDia.get(k);
    dias.push({ dia: k, pix: d?.pix || 0, vendas: d?.vendas || 0, receitaCents: d?.receita || 0 });
  }
  const horas = Array.from({ length: 24 }, (_, h) => {
    const r = hora.find((x) => x.h === h);
    return { hora: h, starts: r?.starts || 0, vendas: r?.vendas || 0 };
  });
  return { dias, horas };
}

async function origens(botIds: string[], p: Periodo) {
  const ids = Prisma.join(botIds);
  const rows = await prisma.$queryRaw<{ origem: string | null; tipo: string; n: number; v: number }[]>`
    SELECT origem, tipo, count(*)::int AS n, COALESCE(sum("valorCents"), 0)::int AS v
    FROM events
    WHERE "botId" IN (${ids}) AND tipo IN ('start', 'pix_gerado', 'pix_pago')
      AND "createdAt" >= ${p.desde} AND "createdAt" < ${p.ate}
    GROUP BY 1, 2`;
  const postIds = [...new Set(rows.map((r) => postIdFromOrigem(r.origem)).filter((x): x is string => Boolean(x)))];
  const posts = postIds.length
    ? await prisma.channelPost.findMany({ where: { id: { in: postIds } }, select: { id: true, sentAt: true, channel: { select: { title: true } } } })
    : [];
  const links = await prisma.smartLink.findMany({ select: { slug: true, name: true } });
  const nome = (o: string | null) => {
    if (!o) return "Direto / sem código";
    const pid = postIdFromOrigem(o);
    if (pid) {
      const post = posts.find((x) => x.id === pid);
      return post ? `Post · ${post.channel.title}${post.sentAt ? ` (${post.sentAt.toLocaleDateString("pt-BR", { timeZone: TZ })})` : ""}` : "Post (apagado)";
    }
    const l = links.find((x) => x.slug === o);
    return l ? `Link · ${l.name}` : o === "previas" || o === "previa" ? "Prévias (link genérico)" : o;
  };
  const map = new Map<string, { origem: string; nome: string; starts: number; pix: number; vendas: number; receitaCents: number }>();
  for (const r of rows) {
    const k = r.origem || "";
    const a = map.get(k) ?? { origem: k, nome: nome(r.origem), starts: 0, pix: 0, vendas: 0, receitaCents: 0 };
    if (r.tipo === "start") a.starts += r.n;
    else if (r.tipo === "pix_gerado") a.pix += r.n;
    else {
      a.vendas += r.n;
      a.receitaCents += r.v;
    }
    map.set(k, a);
  }
  return [...map.values()]
    .map((o) => ({ ...o, conversao: pct(o.vendas, o.starts) }))
    .sort((a, b) => b.vendas - a.vendas || b.starts - a.starts)
    .slice(0, 30);
}

/** Visão completa para a página de insights e o MCP. */
export async function insightsFluxo(input: { botIds: string[]; periodo: Periodo; gatilho?: string | null; comparar?: boolean }) {
  const { botIds, periodo } = input;
  const bots = await prisma.bot.findMany({ where: { id: { in: botIds } }, select: { id: true, name: true, username: true } });
  if (!bots.length) throw new Error("Nenhum bot encontrado");
  const ids = bots.map((b) => b.id);

  const anterior: Periodo = { desde: new Date(periodo.desde.getTime() - (periodo.ate.getTime() - periodo.desde.getTime())), ate: periodo.desde };
  // em dois lotes para não estourar o pool de conexões do banco
  const [steps, etapas, parados] = await Promise.all([
    prisma.flowStep.findMany({
      where: { botId: { in: ids }, ...(input.gatilho ? { gatilho: input.gatilho } : {}) },
      select: { id: true, botId: true, gatilho: true, atrasoMinutos: true, atrasoSegundos: true, ordem: true, texto: true, midiaId: true, planIdsJson: true, ativo: true, publicado: true, excluirAoPublicar: true },
    }),
    porEtapa(ids, periodo),
    leadsParados(ids),
  ]);
  const [resumo, resumoAnterior, serie, origem] = await Promise.all([
    resumoPedidos(ids, periodo),
    input.comparar === false ? Promise.resolve(null) : resumoPedidos(ids, anterior),
    series(ids, periodo),
    origens(ids, periodo),
  ]);

  const ordemG = Object.fromEntries(GATILHOS.map((g, i) => [g, i]));
  steps.sort(
    (a, b) =>
      a.botId.localeCompare(b.botId) || (ordemG[a.gatilho] ?? 9) - (ordemG[b.gatilho] ?? 9) || a.atrasoMinutos - b.atrasoMinutos || a.atrasoSegundos - b.atrasoSegundos || a.ordem - b.ordem,
  );
  const botNome = (id: string) => {
    const b = bots.find((x) => x.id === id);
    return b?.username ? `@${b.username}` : b?.name || id;
  };

  const linhas = steps.map((s) => {
    const a = etapas.agg.get(s.id) ?? vazio();
    return {
      stepId: s.id,
      botId: s.botId,
      bot: botNome(s.botId),
      gatilho: s.gatilho,
      atrasoMinutos: s.atrasoMinutos,
      atrasoSegundos: s.atrasoSegundos,
      texto: strip(s.texto).slice(0, 140),
      temMidia: Boolean(s.midiaId),
      temPlanos: s.planIdsJson !== "[]",
      ativa: s.ativo && s.publicado && !s.excluirAoPublicar,
      ...a,
      aguardando: parados.porStep.get(s.id)?.size || 0,
      taxaPix: pct(a.pix, a.leads),
      taxaVenda: pct(a.vendas, a.leads),
      taxaBloqueio: pct(a.bloqueios, a.leads),
    };
  });
  // etapas que receberam eventos mas já foram apagadas
  const conhecidas = new Set(steps.map((s) => s.id));
  const removidas = vazio();
  for (const [id, a] of etapas.agg) {
    if (conhecidas.has(id)) continue;
    for (const k of Object.keys(removidas) as (keyof StepAgg)[]) removidas[k] += a[k];
  }

  return {
    periodo: { desde: periodo.desde.toISOString(), ate: periodo.ate.toISOString() },
    bots: bots.map((b) => ({ id: b.id, nome: botNome(b.id) })),
    resumo,
    resumoAnterior,
    etapas: linhas,
    etapasRemovidas: removidas.enviados || removidas.vendas || removidas.pix ? removidas : null,
    semEtapa: etapas.semEtapa, // PIX/vendas/bloqueios de quem não recebeu nenhuma etapa antes
    leadsNaCadencia: parados.total,
    serie,
    origens: origem,
  };
}

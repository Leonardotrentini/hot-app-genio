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
import { DEFAULT_RECOVERY, RECOVERY_TRIGGER, TYPE_AFTER, TYPE_BEFORE } from "./pix-recovery";
import {
  atrasoTxt,
  chaveRecuperacao,
  contarStatus,
  filtrarJornadas,
  funil,
  GATILHOS_DA_ABA,
  linhasDaCadencia,
  maiorVazamento,
  MIN_LEADS,
  montarJornadas,
  nomeDaLinha,
  pct,
  recuperacaoPix,
  sacadas,
  type Aba,
  type Dados,
  type EnvioIn,
  type EtapaIn,
  type EventoIn,
  type InteracaoIn,
  type Jornada,
  type LeadIn,
  type PedidoIn,
} from "./flow-jornada";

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

const lerJson = <T extends object>(t: string | null | undefined): Partial<T> => {
  try {
    return (JSON.parse(t || "{}") as T) || {};
  } catch {
    return {};
  }
};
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

/** Cada lead conta só na PRÓXIMA etapa que vai receber (antes ele contava em todas as que estavam na fila). */
async function leadsParados(botIds: string[]) {
  const pend = await prisma.followUp.findMany({
    where: { botId: { in: botIds }, type: FLOW_TYPE, status: "pending" },
    orderBy: { runAt: "asc" },
    select: { botId: true, payloadJson: true, telegramUserId: true },
  });
  const porStep = new Map<string, number>();
  const vistos = new Set<string>();
  for (const f of pend) {
    const p = lerJson<{ stepId?: string; teste?: boolean }>(f.payloadJson);
    const lead = `${f.botId}|${f.telegramUserId}`;
    if (!p.stepId || p.teste || vistos.has(lead)) continue;
    vistos.add(lead);
    porStep.set(p.stepId, (porStep.get(p.stepId) ?? 0) + 1);
  }
  return { porStep, total: vistos.size };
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

/** Código do link do /start → nome para a tela. */
async function nomesDasOrigens(codigos: (string | null)[]) {
  const postIds = [...new Set(codigos.map(postIdFromOrigem).filter((x): x is string => Boolean(x)))];
  const posts = postIds.length
    ? await prisma.channelPost.findMany({ where: { id: { in: postIds } }, select: { id: true, sentAt: true, channel: { select: { title: true } } } })
    : [];
  const links = await prisma.smartLink.findMany({ select: { slug: true, name: true } });
  return (o: string | null) => {
    if (!o) return "Direto / sem código";
    const pid = postIdFromOrigem(o);
    if (pid) {
      const post = posts.find((x) => x.id === pid);
      return post ? `Post · ${post.channel.title}${post.sentAt ? ` (${post.sentAt.toLocaleDateString("pt-BR", { timeZone: TZ })})` : ""}` : "Post (apagado)";
    }
    const l = links.find((x) => x.slug === o);
    return l ? `Link · ${l.name}` : o === "previas" || o === "previa" ? "Prévias (link genérico)" : o;
  };
}

async function origens(botIds: string[], p: Periodo) {
  const ids = Prisma.join(botIds);
  const rows = await prisma.$queryRaw<{ origem: string | null; tipo: string; n: number; v: number }[]>`
    SELECT origem, tipo, count(*)::int AS n, COALESCE(sum("valorCents"), 0)::int AS v
    FROM events
    WHERE "botId" IN (${ids}) AND tipo IN ('start', 'pix_gerado', 'pix_pago')
      AND "createdAt" >= ${p.desde} AND "createdAt" < ${p.ate}
    GROUP BY 1, 2`;
  const nome = await nomesDasOrigens(rows.map((r) => r.origem));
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

/** Movimento do período (tudo o que aconteceu nele), para o MCP, o relatório e o editor de fluxo. A página usa painelFluxo. */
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
      aguardando: parados.porStep.get(s.id) || 0,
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

// ───────────────────────── Página Insights do fluxo ─────────────────────────

/** IDs do Telegram usados em teste: INSIGHTS_TEST_IDS, separados por vírgula ou espaço. */
export const idsDeTeste = () => (process.env.INSIGHTS_TEST_IDS || "").split(/[\s,;]+/).filter((x) => /^\d+$/.test(x));

export const PERIODOS = ["hoje", "ontem", "7d", "30d", "datas"] as const;
export type NomePeriodo = (typeof PERIODOS)[number];
export type PeriodoPainel = Periodo & { nome: NomePeriodo; dias: number; incluiHoje: boolean };

/** Dias inteiros no fuso de Brasília. 7 e 30 dias incluem hoje. */
export function periodoDoPainel(q: { periodo?: string | null; desde?: string | null; ate?: string | null }, agora = new Date()): PeriodoPainel {
  const nome = (q.periodo || "hoje") as NomePeriodo;
  if (!PERIODOS.includes(nome)) throw new Error("Período inválido");
  const dia = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  const t = agora.getTime();
  const hoje = dia(t);
  let [de, ate] = [hoje, hoje];
  if (nome === "ontem") de = ate = dia(t - DIA);
  else if (nome === "7d") de = dia(t - 6 * DIA);
  else if (nome === "30d") de = dia(t - 29 * DIA);
  else if (nome === "datas") {
    if (![q.desde, q.ate].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || ""))) throw new Error("Escolha as duas datas");
    [de, ate] = [q.desde!, q.ate!];
    if (de > ate) throw new Error("A data inicial precisa ser antes da final");
  }
  const p = resolverPeriodo({ desde: de, ate });
  return { ...p, nome, dias: Math.round((p.ate.getTime() - p.desde.getTime()) / DIA), incluiHoje: de <= hoje && hoje <= ate };
}

type Filtro = { botIds: string[]; periodo: Periodo; aba: Aba; excluir: string[] };

/**
 * Quem entra na conta: novos = deu /start no período; clientes = recebeu mensagem de cliente no período ou,
 * se ele ainda está correndo, tem uma na fila.
 * As outras consultas partem daqui, sempre do momento em que a pessoa entrou.
 */
function coorte(f: Filtro, etapas: EtapaIn[]) {
  const doCliente = etapas.filter((e) => GATILHOS_DA_ABA.clientes.includes(e.gatilho)).map((e) => e.id);
  const tipo =
    f.aba === "novos"
      ? Prisma.sql`tipo = 'start'`
      : Prisma.sql`tipo = 'flow_enviado' AND "stepId" IN (${Prisma.join(doCliente.length ? doCliente : [""])})`;
  const semTestes = f.excluir.length ? Prisma.sql`AND "telegramUserId" NOT IN (${Prisma.join(f.excluir)})` : Prisma.empty;
  const naFila =
    f.aba === "clientes" && f.periodo.ate > new Date()
      ? Prisma.sql`UNION ALL
        SELECT "botId", "telegramUserId", "createdAt", NULL FROM "FollowUp"
        WHERE "botId" IN (${Prisma.join(f.botIds)}) AND type = ${FLOW_TYPE} AND status = 'pending'
          AND "payloadJson" LIKE ANY (ARRAY[${Prisma.join(GATILHOS_DA_ABA.clientes.map((g) => `%"gatilho":"${g}"%`))}])
          AND "payloadJson" NOT LIKE '%"teste":true%' ${semTestes}`
      : Prisma.empty;
  return Prisma.sql`c AS (
    SELECT "botId", "telegramUserId", min("createdAt") AS entrou,
      (array_agg(origem ORDER BY "createdAt") FILTER (WHERE origem IS NOT NULL))[1] AS origem
    FROM (
      SELECT "botId", "telegramUserId", "createdAt", origem FROM events
      WHERE "botId" IN (${Prisma.join(f.botIds)}) AND ${tipo} AND "telegramUserId" IS NOT NULL ${semTestes}
        AND "createdAt" >= ${f.periodo.desde} AND "createdAt" <= ${f.periodo.ate}
      ${naFila}
    ) x
    GROUP BY 1, 2
  )`;
}

async function carregarLeads(f: Filtro, etapas: EtapaIn[]): Promise<LeadIn[]> {
  const rows = await prisma.$queryRaw<
    { botId: string; userId: string; entrou: Date; origem: string | null; status: string | null; username: string | null; firstName: string | null; lastName: string | null; conversaId: string | null }[]
  >`
    WITH ${coorte(f, etapas)}
    SELECT c."botId", c."telegramUserId" AS "userId", c.entrou, c.origem, l.status, l."telegramUsername" AS username, l."firstName", l."lastName", v.id AS "conversaId"
    FROM c
    LEFT JOIN "Lead" l ON l."botId" = c."botId" AND l."telegramUserId" = c."telegramUserId"
    LEFT JOIN "Conversation" v ON v."botId" = c."botId" AND v."telegramUserId" = c."telegramUserId"`;
  return rows.map((r) => ({
    botId: r.botId,
    userId: r.userId,
    nome: [r.firstName, r.lastName].filter(Boolean).join(" ") || null,
    username: r.username,
    conversaId: r.conversaId,
    entrouEm: r.entrou,
    origem: r.origem,
    bloqueado: r.status === "blocked",
  }));
}

async function carregarDados(f: Filtro, etapas: EtapaIn[], leads: LeadIn[]): Promise<Dados> {
  const c = coorte(f, etapas);
  const [eventos, pedidos, fila, interacoes] = await Promise.all([
    prisma.$queryRaw<EventoIn[]>`
      WITH ${c}
      SELECT e."botId", e."telegramUserId" AS "userId", e.tipo, e."stepId", e."createdAt" AS em, CASE WHEN e.tipo = 'flow_enviado' THEN e."metaJson" END AS meta
      FROM c JOIN events e ON e."botId" = c."botId" AND e."telegramUserId" = c."telegramUserId"
      WHERE e.tipo IN ('flow_enviado', 'bloqueou_bot') AND e."createdAt" >= c.entrou`,
    prisma.$queryRaw<PedidoIn[]>`
      WITH ${c}
      SELECT o."botId", o."telegramUserId" AS "userId", o.status, o."amountCents" AS "valorCents", o."createdAt" AS "criadoEm", o."paidAt" AS "pagoEm", o."expiresAt" AS "expiraEm"
      FROM c JOIN "Order" o ON o."botId" = c."botId" AND o."telegramUserId" = c."telegramUserId"
      WHERE o."createdAt" >= c.entrou OR o."paidAt" >= c.entrou`,
    prisma.$queryRaw<{ botId: string; userId: string; tipo: string; status: string; payload: string; runAt: Date; enviadoEm: Date }[]>`
      WITH ${c}
      SELECT f."botId", f."telegramUserId" AS "userId", f.type AS tipo, f.status, f."payloadJson" AS payload, f."runAt", f."updatedAt" AS "enviadoEm"
      FROM c JOIN "FollowUp" f ON f."botId" = c."botId" AND f."telegramUserId" = c."telegramUserId"
      WHERE (f.type IN (${FLOW_TYPE}, 'pix_reminder', 'downsell') AND f.status IN ('pending', 'processing'))
        OR (f.type IN (${TYPE_BEFORE}, ${TYPE_AFTER}) AND f.status IN ('pending', 'processing', 'sent'))`,
    // botões ("[callback] …") e mensagens da pessoa; o /start fica de fora
    prisma.$queryRaw<InteracaoIn[]>`
      WITH ${c}
      SELECT v."botId", v."telegramUserId" AS "userId", m."createdAt" AS em
      FROM c JOIN "Conversation" v ON v."botId" = c."botId" AND v."telegramUserId" = c."telegramUserId"
      JOIN "Message" m ON m."conversationId" = v.id
      WHERE m.direction = 'in' AND m."createdAt" >= c.entrou AND coalesce(m.text, '') NOT LIKE '/start%'`,
  ]);
  const envios = fila.flatMap((r): EnvioIn[] => {
    const p = lerJson<{ stepId: string; teste: boolean; step: { when: string; delayMinutes: number } }>(r.payload);
    if (p.teste) return [];
    return [{ botId: r.botId, userId: r.userId, tipo: r.tipo, status: r.status, stepId: p.stepId ?? null, recuperacao: p.step ?? null, runAt: r.runAt, enviadoEm: r.enviadoEm }];
  });
  return { leads, eventos, pedidos, envios, interacoes };
}

async function carregarEtapas(botIds: string[]) {
  const [bots, steps] = await Promise.all([
    prisma.bot.findMany({ where: { id: { in: botIds } }, select: { id: true, name: true, username: true } }),
    prisma.flowStep.findMany({
      where: { botId: { in: botIds } },
      select: { id: true, botId: true, gatilho: true, atrasoMinutos: true, atrasoSegundos: true, ordem: true, texto: true, midiaId: true, planIdsJson: true, botoesJson: true, ativo: true, publicado: true, excluirAoPublicar: true },
    }),
  ]);
  if (!bots.length) throw new Error("Nenhum bot encontrado");
  const midiaIds = [...new Set(steps.flatMap((s) => (s.midiaId ? [s.midiaId] : [])))];
  const midias = new Map(
    (midiaIds.length ? await prisma.media.findMany({ where: { id: { in: midiaIds } }, select: { id: true, tipo: true, nomeArquivo: true } }) : []).map((m) => [
      m.id,
      { id: m.id, tipo: m.tipo, nome: m.nomeArquivo },
    ]),
  );
  const nomes = new Map(bots.map((b) => [b.id, b.username ? `@${b.username}` : b.name]));
  const etapas: EtapaIn[] = steps.map((s) => ({
    id: s.id,
    botId: s.botId,
    bot: nomes.get(s.botId) || s.botId,
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    atrasoSegundos: s.atrasoSegundos,
    ordem: s.ordem,
    texto: s.texto.replace(/<[^>]+>/g, "").trim(),
    midia: (s.midiaId && midias.get(s.midiaId)) || null,
    temPlanos: s.planIdsJson !== "[]" || /"tipo":"(mostrar_planos|plano)"/.test(s.botoesJson),
    // o motor manda enquanto estiver publicada, mesmo com exclusão pendente no rascunho
    ativa: s.ativo && s.publicado,
  }));
  return { bots: [...nomes].map(([id, nome]) => ({ id, nome })), etapas };
}

/** Mensagens de recuperação configuradas nos bots, para o funil mostrar também as que ninguém recebeu. */
async function recuperacaoConfigurada(botIds: string[]) {
  const rows = await prisma.automation.findMany({
    where: { botId: { in: botIds }, triggerType: RECOVERY_TRIGGER },
    orderBy: { createdAt: "asc" },
    select: { botId: true, graphJson: true, isActive: true },
  });
  const passos = botIds.flatMap((id) => {
    const r = rows.find((x) => x.botId === id);
    if (r && !r.isActive) return [];
    return (r && lerJson<{ steps: { when: string; delayMinutes: number }[] }>(r.graphJson).steps) || DEFAULT_RECOVERY.steps;
  });
  return [...new Map(passos.map((s) => [chaveRecuperacao(s), { when: s.when, delayMinutes: s.delayMinutes }])).values()];
}

/** Mesmo período, N dias antes, visto no mesmo ponto do dia. null = menos de 30 leads para comparar. */
async function funilAnterior(f: Filtro, etapas: EtapaIn[], dias: number, agora: Date) {
  const antes = (d: Date) => new Date(d.getTime() - dias * DIA);
  const limite = antes(agora);
  const periodo = { desde: antes(f.periodo.desde), ate: new Date(Math.min(antes(f.periodo.ate).getTime(), limite.getTime())) };
  if (periodo.ate <= periodo.desde) return null;
  const g = { ...f, periodo };
  const leads = await carregarLeads(g, etapas);
  if (leads.length < MIN_LEADS) return null;
  const d = await carregarDados(g, etapas, leads);
  const { entraram, viram, ofertaIncompleta, geraramPix, pagaram, receitaCents } = funil(
    montarJornadas(
      {
        leads,
        eventos: d.eventos.filter((e) => e.em <= limite),
        pedidos: d.pedidos.filter((p) => p.criadoEm <= limite).map((p) => (p.pagoEm && p.pagoEm > limite ? { ...p, status: "pending", pagoEm: null } : p)),
        envios: [],
        interacoes: [],
      },
      [...etapas, ...etapasApagadas(d, etapas, [])],
      limite,
    ),
  );
  return { entraram, viram: ofertaIncompleta ? null : viram, geraramPix, pagaram, receitaCents };
}

/**
 * Etapas apagadas do fluxo que alguém da conta recebeu: sem elas, quem saiu nelas sumiria da tabela.
 * O texto se perdeu; o horário é a mediana de quando elas chegaram depois da entrada.
 */
function etapasApagadas(d: Dados, etapas: EtapaIn[], bots: { id: string; nome: string }[]): EtapaIn[] {
  const conhecidas = new Set(etapas.map((e) => e.id));
  const entrou = new Map(d.leads.map((l) => [`${l.botId}|${l.userId}`, l.entrouEm.getTime()]));
  const achadas = new Map<string, { botId: string; gatilho: string; esperas: number[] }>();
  for (const e of d.eventos) {
    if (e.tipo !== "flow_enviado" || !e.stepId || conhecidas.has(e.stepId)) continue;
    const a = achadas.get(e.stepId) ?? { botId: e.botId, gatilho: lerJson<{ gatilho: string }>(e.meta).gatilho || "sem_compra", esperas: [] };
    a.esperas.push(e.em.getTime() - (entrou.get(`${e.botId}|${e.userId}`) ?? e.em.getTime()));
    achadas.set(e.stepId, a);
  }
  return [...achadas].map(([id, a]) => {
    const seg = Math.max(0, Math.round(a.esperas.sort((x, y) => x - y)[Math.floor(a.esperas.length / 2)] / 1000));
    return {
      id,
      botId: a.botId,
      bot: bots.find((b) => b.id === a.botId)?.nome || a.botId,
      gatilho: a.gatilho,
      atrasoMinutos: Math.floor(seg / 60),
      atrasoSegundos: seg < 60 ? seg : 0,
      ordem: 0,
      texto: "",
      midia: null,
      temPlanos: false,
      ativa: false,
      apagada: true,
    };
  });
}

type PedidoPainel = { botIds: string[]; periodo: PeriodoPainel; aba?: Aba; excluirTestes?: boolean; agora?: Date };

async function jornadasDoPainel(input: PedidoPainel) {
  const agora = input.agora ?? new Date();
  const { bots, etapas } = await carregarEtapas(input.botIds);
  const filtro: Filtro = { botIds: bots.map((b) => b.id), periodo: input.periodo, aba: input.aba ?? "novos", excluir: input.excluirTestes === false ? [] : idsDeTeste() };
  const leads = await carregarLeads(filtro, etapas);
  const dados = leads.length ? await carregarDados(filtro, etapas, leads) : { leads, eventos: [], pedidos: [], envios: [], interacoes: [] };
  etapas.push(...etapasApagadas(dados, etapas, bots));
  return { agora, bots, etapas, filtro, js: montarJornadas(dados, etapas, agora) };
}

const horaBrasilia = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));
const diaBrasilia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Tudo o que a página Insights do fluxo mostra, contado sobre as mesmas jornadas. */
export async function painelFluxo(input: PedidoPainel) {
  const { agora, bots, etapas, filtro, js } = await jornadasDoPainel(input);
  const { aba } = filtro;
  const [anterior, configuradas, nomeOrigem] = await Promise.all([
    funilAnterior(filtro, etapas, input.periodo.dias, agora),
    recuperacaoConfigurada(filtro.botIds),
    nomesDasOrigens(js.map((j) => j.lead.origem)),
  ]);
  const { linhas, fora, total } = linhasDaCadencia(js, etapas, aba);
  const horas = Array.from({ length: 24 }, (_, hora) => ({ hora, entraram: 0, vendas: 0 }));
  const dias = Array.from({ length: input.periodo.dias }, (_, i) => ({ dia: diaBrasilia(new Date(input.periodo.desde.getTime() + i * DIA)), entraram: 0, pix: 0, vendas: 0, receitaCents: 0 }));
  const porDia = new Map(dias.map((d) => [d.dia, d]));
  const origem = new Map<string, { origem: string; nome: string; entraram: number; pix: number; vendas: number; receitaCents: number }>();
  for (const j of js) {
    const rec = [...j.receitaPorEtapa.values()].reduce((a, b) => a + b, 0);
    horas[horaBrasilia(j.lead.entrouEm)].entraram += 1;
    if (j.pagouEm) horas[horaBrasilia(j.pagouEm)].vendas += 1;
    const k = j.lead.origem || "";
    const o = origem.get(k) ?? { origem: k, nome: nomeOrigem(j.lead.origem), entraram: 0, pix: 0, vendas: 0, receitaCents: 0 };
    origem.set(k, o);
    for (const x of [porDia.get(diaBrasilia(j.lead.entrouEm)), o]) {
      if (!x) continue;
      x.entraram += 1;
      if (j.pixEm) x.pix += 1;
      if (j.vendaEm) x.vendas += 1;
      x.receitaCents += rec;
    }
  }
  const pagos = js.flatMap((j) => j.pedidos.filter((p) => p.status === "paid" && p.pagoEm));
  const minutos = pagos.map((p) => (p.pagoEm!.getTime() - p.criadoEm.getTime()) / 60000).sort((a, b) => a - b);
  const vazamento = maiorVazamento(linhas);
  const comBot = bots.length > 1;
  const linhaVazamento = linhas.find((l) => l.id === vazamento.id);
  return {
    atualizadoEm: agora.toISOString(),
    periodo: { nome: input.periodo.nome, desde: input.periodo.desde.toISOString(), ate: input.periodo.ate.toISOString(), dias: input.periodo.dias, incluiHoje: input.periodo.incluiHoje },
    aba,
    testesConfigurados: idsDeTeste().length,
    bots,
    funil: funil(js),
    anterior,
    status: contarStatus(js),
    vazamento: { ...vazamento, nome: linhaVazamento ? nomeDaLinha(linhaVazamento, comBot) : null },
    cadencia: { linhas, fora, total },
    recuperacao: recuperacaoPix(js, configuradas, agora),
    sacadas: sacadas(linhas, horas, comBot),
    extras: {
      ticketMedioCents: pagos.length ? Math.round(pagos.reduce((s, p) => s + p.valorCents, 0) / pagos.length) : null,
      minutosAtePagarMediana: minutos.length ? Math.round(minutos[Math.floor(minutos.length / 2)]) : null,
    },
    serie: { dias, horas },
    origens: [...origem.values()].map((o) => ({ ...o, conversao: pct(o.vendas, o.entraram) })).sort((a, b) => b.vendas - a.vendas || b.entraram - a.entraram),
  };
}
export type Painel = Awaited<ReturnType<typeof painelFluxo>>;

const MAX_LISTA = 500;

/** Quem está por trás de um número da página. */
export async function leadsDoPainel(input: PedidoPainel & { lista: string }) {
  const { bots, etapas, js } = await jornadasDoPainel(input);
  const achados = filtrarJornadas(js, input.lista).sort((a, b) => b.lead.entrouEm.getTime() - a.lead.entrouEm.getTime());
  const etapa = new Map(etapas.map((e) => [e.id, e]));
  const nomeEtapa = (id: string) => {
    const e = etapa.get(id);
    return e?.apagada ? `${atrasoTxt(e)} · etapa apagada` : e ? `${atrasoTxt(e)} · ${e.texto.replace(/\s+/g, " ").slice(0, 60) || "(sem texto)"}` : "etapa apagada";
  };
  const nomeRecuperacao = (j: Jornada) => {
    const [when, min] = (j.ultima?.recuperacao || "").split(":");
    return `${when === "after_expiry" ? "Oferta depois do Pix vencer" : "Lembrete do Pix"} (${atrasoTxt({ atrasoMinutos: Number(min) })})`;
  };
  return {
    total: achados.length,
    leads: achados.slice(0, MAX_LISTA).map((j) => ({
      id: `${j.lead.botId}|${j.lead.userId}`,
      nome: j.lead.nome,
      username: j.lead.username,
      userId: j.lead.userId,
      bot: bots.length > 1 ? (bots.find((b) => b.id === j.lead.botId)?.nome ?? null) : null,
      entrouEm: j.lead.entrouEm.toISOString(),
      ultimaMensagem: !j.ultima ? null : j.ultima.stepId ? nomeEtapa(j.ultima.stepId) : nomeRecuperacao(j),
      ultimaEm: j.ultima?.em.toISOString() ?? null,
      status: j.status,
      conversaId: j.lead.conversaId,
    })),
  };
}
export type ListaDeLeads = Awaited<ReturnType<typeof leadsDoPainel>>;

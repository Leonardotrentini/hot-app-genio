/**
 * Modelos: agrupam bots (e por herança canais, planos, mídias, pedidos...) para filtrar o painel.
 *
 * Filtro ativo: ?modeloId=... na URL (MCP e chamadas explícitas) ou o cookie "hot_modelo" (seletor do painel).
 * Valor especial "sem" = bots sem modelo. Sem filtro = tudo (comportamento antigo).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export const MODELO_COOKIE = "hot_modelo";
export const SEM_MODELO = "sem";

function cookieValue(header: string | null, name: string) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("=")) || null;
  }
  return null;
}

/** Modelo selecionada na requisição (query tem prioridade sobre o cookie). null = todas. */
export function modeloDaReq(req?: Request | null): string | null {
  if (!req) return null;
  let fromQuery: string | null = null;
  try {
    fromQuery = new URL(req.url).searchParams.get("modeloId");
  } catch {
    fromQuery = null;
  }
  const v = (fromQuery || cookieValue(req.headers.get("cookie"), MODELO_COOKIE) || "").trim();
  return v && v !== "todas" ? v.slice(0, 64) : null;
}

/** where de Bot para a modelo (vazio = sem filtro). */
export function botWhere(modelo: string | null): Prisma.BotWhereInput {
  if (!modelo) return {};
  return { modeloId: modelo === SEM_MODELO ? null : modelo };
}

/** where para tabelas com relação `bot` (Channel, Plan, Order, Membership...). */
export function viaBot(modelo: string | null) {
  return modelo ? { bot: botWhere(modelo) } : {};
}

/** ids dos bots da modelo (null = sem filtro). Útil quando a tabela não tem relação `bot`. */
export async function botIdsDaModelo(modelo: string | null) {
  if (!modelo) return null;
  const bots = await prisma.bot.findMany({ where: botWhere(modelo), select: { id: true } });
  return bots.map((b) => b.id);
}

// ───────────────────────── CRUD ─────────────────────────

export async function listarModelos() {
  const modelos = await prisma.modelo.findMany({
    orderBy: { nome: "asc" },
    include: { bots: { select: { id: true, name: true, username: true, isActive: true }, orderBy: { name: "asc" } } },
  });
  const semModelo = await prisma.bot.count({ where: { modeloId: null } });
  return { modelos, semModelo };
}

export async function criarModelo(input: { nome: string; cor?: string; notas?: string | null; botIds?: string[] }) {
  const nome = input.nome.trim();
  if (!nome) throw new Error("Nome obrigatório");
  const existe = await prisma.modelo.findFirst({ where: { nome: { equals: nome, mode: "insensitive" } } });
  if (existe) throw new Error(`Já existe a modelo "${existe.nome}"`);
  const modelo = await prisma.modelo.create({
    data: { nome, cor: input.cor || "#9dff14", notas: input.notas ?? null },
  });
  if (input.botIds?.length) await atribuirBots(modelo.id, input.botIds);
  return modelo;
}

export async function atualizarModelo(id: string, patch: { nome?: string; cor?: string; notas?: string | null; ativo?: boolean }) {
  const data: Prisma.ModeloUpdateInput = {};
  if (patch.nome !== undefined) {
    const nome = patch.nome.trim();
    if (!nome) throw new Error("Nome obrigatório");
    const outro = await prisma.modelo.findFirst({ where: { nome: { equals: nome, mode: "insensitive" }, id: { not: id } } });
    if (outro) throw new Error(`Já existe a modelo "${outro.nome}"`);
    data.nome = nome;
  }
  if (patch.cor !== undefined) data.cor = patch.cor;
  if (patch.notas !== undefined) data.notas = patch.notas;
  if (patch.ativo !== undefined) data.ativo = patch.ativo;
  return prisma.modelo.update({ where: { id }, data });
}

/** Exclui a modelo; os bots dela ficam "sem modelo" (nada mais é apagado). */
export async function excluirModelo(id: string) {
  const bots = await prisma.bot.updateMany({ where: { modeloId: id }, data: { modeloId: null } });
  await prisma.modelo.delete({ where: { id } });
  return { botsLiberados: bots.count };
}

/** Coloca os bots nesta modelo (tirando da anterior). modeloId null = tira de qualquer modelo. */
export async function atribuirBots(modeloId: string | null, botIds: string[]) {
  const ids = [...new Set(botIds)].filter(Boolean);
  if (!ids.length) throw new Error("Informe ao menos um bot");
  const found = await prisma.bot.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const missing = ids.filter((i) => !found.some((b) => b.id === i));
  if (missing.length) throw new Error(`Bot(s) não encontrado(s): ${missing.join(", ")}`);
  if (modeloId) {
    const m = await prisma.modelo.findUnique({ where: { id: modeloId }, select: { id: true } });
    if (!m) throw new Error("Modelo não encontrada");
  }
  const r = await prisma.bot.updateMany({ where: { id: { in: ids } }, data: { modeloId } });
  return { atualizados: r.count };
}

// ───────────────────────── Visão geral ─────────────────────────

/** Visão geral de uma modelo (ou "sem"): bots, canais, cofres, mídias, fluxo e vendas do período. */
export async function visaoGeral(modelo: string, dias = 30) {
  const info =
    modelo === SEM_MODELO
      ? { id: SEM_MODELO, nome: "Sem modelo", cor: "#64748b", notas: null as string | null, ativo: true }
      : await prisma.modelo.findUnique({ where: { id: modelo }, select: { id: true, nome: true, cor: true, notas: true, ativo: true } });
  if (!info) throw new Error("Modelo não encontrada");

  const bw = botWhere(modelo);
  const desde = new Date(Date.now() - Math.max(1, Math.min(dias, 365)) * 86400_000);
  const now = new Date();

  const bots = await prisma.bot.findMany({
    where: bw,
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, username: true, isActive: true,
      vaultChatId: true, vaultTitle: true, vaultStatus: true, vaultError: true,
      funnel: { select: { name: true } },
    },
  });
  const botIds = bots.map((b) => b.id);
  const inBots = { botId: { in: botIds } };
  // canais-cofre guardam mídias: não entram como canal da modelo
  const cofres = bots.map((b) => b.vaultChatId).filter((x): x is string => Boolean(x));

  const [channels, members, midias, etapas, pagos, pendentes, leads, starts] = await Promise.all([
    prisma.channel.findMany({
      where: { ...inBots, isActive: true, ...(cofres.length ? { chatId: { notIn: cofres } } : {}) },
      select: { id: true, title: true, botId: true, chatId: true, _count: { select: { memberships: { where: { status: "active", expiresAt: { gt: now } } } } } },
      orderBy: { title: "asc" },
    }),
    prisma.membership.count({ where: { ...inBots, status: "active", expiresAt: { gt: now } } }),
    prisma.media.groupBy({ by: ["botId", "status"], where: inBots, _count: true }),
    prisma.flowStep.groupBy({ by: ["botId", "publicado"], where: { ...inBots, ativo: true }, _count: true }),
    prisma.order.aggregate({ where: { ...inBots, status: "paid", paidAt: { gte: desde } }, _sum: { amountCents: true }, _count: true }),
    prisma.order.count({ where: { ...inBots, createdAt: { gte: desde } } }),
    prisma.lead.count({ where: { ...inBots, createdAt: { gte: desde } } }),
    prisma.event.count({ where: { ...inBots, tipo: "start", createdAt: { gte: desde } } }),
  ]);

  const midiaPorBot = (botId: string) => {
    const rows = midias.filter((m) => m.botId === botId);
    const total = rows.reduce((a, r) => a + r._count, 0);
    const prontas = rows.filter((r) => r.status === "ready").reduce((a, r) => a + r._count, 0);
    const erro = rows.filter((r) => r.status === "error").reduce((a, r) => a + r._count, 0);
    return { total, prontas, erro, processando: total - prontas - erro };
  };
  const etapasPorBot = (botId: string) => {
    const rows = etapas.filter((e) => e.botId === botId);
    return {
      publicadas: rows.filter((r) => r.publicado).reduce((a, r) => a + r._count, 0),
      rascunho: rows.filter((r) => !r.publicado).reduce((a, r) => a + r._count, 0),
    };
  };
  const vaultStatus = (b: (typeof bots)[number]) =>
    !b.vaultChatId ? "nao_definido" : b.vaultStatus === "quebrado" ? "quebrado" : b.vaultStatus === "ok" ? "ok" : "nao_verificado";

  return {
    modelo: info,
    periodoDias: Math.round((now.getTime() - desde.getTime()) / 86400_000),
    resumo: {
      bots: bots.length,
      canais: channels.length,
      membrosAtivos: members,
      leadsNovos: leads,
      starts,
      pixGerados: pendentes,
      vendas: pagos._count,
      receitaCents: pagos._sum.amountCents || 0,
    },
    bots: bots.map((b) => ({
      id: b.id,
      nome: b.name,
      username: b.username,
      ativo: b.isActive,
      funil: b.funnel?.name ?? null,
      cofre: { status: vaultStatus(b), titulo: b.vaultTitle, erro: b.vaultError },
      midias: midiaPorBot(b.id),
      etapas: etapasPorBot(b.id),
    })),
    canais: channels.map((c) => ({
      id: c.id,
      titulo: c.title,
      botId: c.botId,
      pendente: c.chatId.startsWith("pending:"),
      membrosAtivos: c._count.memberships,
    })),
  };
}

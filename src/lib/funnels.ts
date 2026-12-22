/** Funis (grupos de bots) e horário de silêncio por bot — usados pelo MCP. */
import { prisma } from "./prisma";
import { HHMM, MAX_CARENCIA_H } from "./quiet-hours";

/** Cria/atualiza o funil: os bots listados entram, os que estavam nele e não foram listados saem. */
export async function setFunnel(input: { nome: string; botIds: string[] }) {
  const nome = input.nome.trim();
  if (!nome) throw new Error("Nome do funil obrigatório");
  const botIds = [...new Set(input.botIds)];
  const bots = await prisma.bot.findMany({ where: { id: { in: botIds } }, select: { id: true, name: true, funnelId: true } });
  const missing = botIds.filter((id) => !bots.some((b) => b.id === id));
  if (missing.length) throw new Error(`Bot(s) não encontrado(s): ${missing.join(", ")}`);
  const funnel = await prisma.funnel.upsert({ where: { name: nome }, update: {}, create: { name: nome } });
  const moved = bots.filter((b) => b.funnelId && b.funnelId !== funnel.id).map((b) => b.name);
  await prisma.$transaction([
    prisma.bot.updateMany({ where: { funnelId: funnel.id, id: { notIn: botIds } }, data: { funnelId: null } }),
    prisma.bot.updateMany({ where: { id: { in: botIds } }, data: { funnelId: funnel.id } }),
  ]);
  if (!botIds.length) await prisma.funnel.delete({ where: { id: funnel.id } });
  return {
    funil: nome,
    bots: bots.map((b) => ({ id: b.id, nome: b.name })),
    ...(moved.length ? { aviso: `Saíram de outro funil: ${moved.join(", ")}` } : {}),
    ...(botIds.length ? {} : { removido: true }),
  };
}

export async function setQuietHours(input: { botId: string; inicio?: string; fim?: string; ativo?: boolean; carenciaHoras?: number }) {
  for (const v of [input.inicio, input.fim]) {
    if (v !== undefined && !HHMM.test(v)) throw new Error(`Horário inválido: ${v} (use HH:MM, ex.: 00:00)`);
  }
  if (input.inicio !== undefined && input.inicio === input.fim) throw new Error("Início e fim não podem ser iguais");
  const h = input.carenciaHoras;
  if (h !== undefined && (!Number.isInteger(h) || h < 0 || h > MAX_CARENCIA_H)) {
    throw new Error(`Carência inválida: use horas inteiras, de 0 a ${MAX_CARENCIA_H}`);
  }
  const b = await prisma.bot.update({
    where: { id: input.botId },
    data: {
      ...(input.inicio !== undefined ? { quietStart: input.inicio } : {}),
      ...(input.fim !== undefined ? { quietEnd: input.fim } : {}),
      ...(input.ativo !== undefined ? { quietEnabled: input.ativo } : {}),
      ...(h !== undefined ? { quietGraceHours: h } : {}),
    },
    select: { id: true, quietEnabled: true, quietStart: true, quietEnd: true, quietGraceHours: true },
  });
  return { botId: b.id, ativo: b.quietEnabled, inicio: b.quietStart, fim: b.quietEnd, carenciaHoras: b.quietGraceHours, fuso: "America/Sao_Paulo" };
}

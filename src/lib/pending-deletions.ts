/**
 * Exclusão automática de mensagens ("apagar após X segundos" na mídia das etapas e do /start).
 * Cada mensagem vira uma linha em pending_deletions logo depois do envio. Um after() (waitUntil da Vercel)
 * espera e apaga quando o tempo é curto; o cron de 1 minuto apaga o que sobrou (timeout, cold start etc.).
 * Não respeita o horário de silêncio: apaga sempre no tempo.
 */
import { after } from "next/server";
import type { Api } from "grammy";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";

export const APAGAR_MIN_S = 5;
export const APAGAR_MAX_S = 3600;
/** Acima disso o after() não espera (passaria do tempo da função): fica só com o cron. */
export const AFTER_MAX_S = 40;
const MAX_TENTATIVAS = 5;
/** Linha presa em "processando" (função morreu no meio) volta para a fila depois disso. */
const PRESO_MS = 2 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Grava as exclusões e, se o tempo for curto, agenda o apagar no after(). Nunca lança erro. */
export async function agendarApagar(input: { botId: string; chatId: number | string; messageIds: number[]; segundos: number; api?: Api }) {
  const { botId, messageIds, segundos } = input;
  if (!messageIds.length || !segundos) return [];
  const chatId = String(input.chatId);
  const deleteAt = new Date(Date.now() + segundos * 1000);
  let ids: string[] = [];
  try {
    const rows = await prisma.$transaction(
      messageIds.map((messageId) => prisma.pendingDeletion.create({ data: { botId, chatId, messageId, deleteAt } })),
    );
    ids = rows.map((r) => r.id);
  } catch (e) {
    console.error("[apagar] não gravou a exclusão", e);
    // sem registro, tenta ao menos pelo after()
  }
  if (segundos <= AFTER_MAX_S && process.env.APAGAR_SO_PELO_CRON !== "1") {
    try {
      after(async () => {
        await sleep(Math.max(0, deleteAt.getTime() - Date.now()));
        if (ids.length) await processarIds(ids, input.api);
        else if (input.api) for (const m of messageIds) await input.api.deleteMessage(chatId, m).catch(() => {});
      });
    } catch {
      // fora de uma requisição (testes/scripts): o cron cuida
    }
  }
  return ids;
}

type Resultado = "apagada" | "erro" | "repetir";

/** Classifica o erro do Telegram: o que não adianta repetir vira concluído/erro. */
export function classificarErro(e: unknown): { status: Resultado; motivo: string } {
  const err = e as { error_code?: number; description?: string; message?: string };
  const desc = String(err?.description || err?.message || e).slice(0, 200);
  const d = desc.toLowerCase();
  if (d.includes("message to delete not found") || d.includes("message not found")) return { status: "apagada", motivo: "já apagada" };
  if (err?.error_code === 403) return { status: "erro", motivo: `bloqueado: ${desc}` };
  if (d.includes("chat not found") || d.includes("can't be deleted") || d.includes("user is deactivated")) return { status: "erro", motivo: desc };
  if (err?.error_code === 400) return { status: "erro", motivo: desc };
  return { status: "repetir", motivo: desc };
}

/** Pega a linha só se ninguém pegou (after e cron nunca apagam a mesma duas vezes). */
async function reservar(id: string) {
  const r = await prisma.pendingDeletion.updateMany({
    where: {
      id,
      OR: [{ status: "pendente" }, { status: "processando", updatedAt: { lt: new Date(Date.now() - PRESO_MS) } }],
    },
    data: { status: "processando", tentativas: { increment: 1 } },
  });
  return r.count === 1;
}

async function apagarUma(row: { id: string; chatId: string; messageId: number; tentativas: number }, api: Api) {
  try {
    await api.deleteMessage(row.chatId, row.messageId);
    await prisma.pendingDeletion.update({ where: { id: row.id }, data: { status: "apagada", erro: null } });
    return "apagada" as const;
  } catch (e) {
    const c = classificarErro(e);
    const status = c.status === "repetir" ? (row.tentativas >= MAX_TENTATIVAS ? "erro" : "pendente") : c.status;
    await prisma.pendingDeletion.update({ where: { id: row.id }, data: { status, erro: c.status === "apagada" ? null : c.motivo } });
    return status;
  }
}

async function processarIds(ids: string[], api?: Api) {
  const out = { apagadas: 0, erros: 0, repetir: 0 };
  const clients = new Map<string, Api | null>();
  const clientFor = async (botId: string) => {
    if (api) return api;
    if (!clients.has(botId)) {
      const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { tokenEnc: true } });
      clients.set(botId, bot ? createTelegramClient(bot.tokenEnc).api : null);
    }
    return clients.get(botId) ?? null;
  };
  for (const id of ids) {
    try {
      if (!(await reservar(id))) continue;
      const row = await prisma.pendingDeletion.findUnique({ where: { id } });
      if (!row) continue;
      const tg = await clientFor(row.botId);
      if (!tg) {
        await prisma.pendingDeletion.update({ where: { id }, data: { status: "erro", erro: "bot não encontrado" } });
        out.erros += 1;
        continue;
      }
      const r = await apagarUma(row, tg);
      if (r === "apagada") out.apagadas += 1;
      else if (r === "erro") out.erros += 1;
      else out.repetir += 1;
    } catch (e) {
      console.error("[apagar]", id, e);
      out.repetir += 1;
    }
  }
  return out;
}

/** Cron: apaga tudo que já venceu e não foi apagado (inclusive o que ficou preso em "processando"). */
export async function processarApagamentosVencidos(limit = 200) {
  const now = new Date();
  const rows = await prisma.pendingDeletion.findMany({
    where: {
      deleteAt: { lte: now },
      OR: [{ status: "pendente" }, { status: "processando", updatedAt: { lt: new Date(now.getTime() - PRESO_MS) } }],
    },
    orderBy: { deleteAt: "asc" },
    take: limit,
    select: { id: true },
  });
  if (!rows.length) return { apagadas: 0, erros: 0, repetir: 0 };
  return processarIds(rows.map((r) => r.id));
}


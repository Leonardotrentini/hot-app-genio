/**
 * Fluxos por gatilho (tabela flow_steps). Cada etapa vira um FollowUp "flow_v2" por lead.
 * - start:        enviada no /start (atraso 0 = na hora, substitui a mensagem de boas-vindas)
 * - apos_start:   X min depois do /start
 * - sem_compra:   X min depois do /start, cancelada quando a pessoa compra
 * - apos_compra:  X min depois do pagamento
 * - vencendo:     X min ANTES do fim do acesso
 * - vencido:      X min DEPOIS do fim do acesso (cancelada se renovar)
 */
import { z } from "zod";
import { InlineKeyboard, type Api } from "grammy";
import { prisma } from "./prisma";
import { isBlockedError, throttleSend } from "./tg-throttle";

export const GATILHOS = ["start", "apos_start", "sem_compra", "apos_compra", "vencendo", "vencido"] as const;
export type Gatilho = (typeof GATILHOS)[number];
export const FLOW_TYPE = "flow_v2";

export const botaoSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("mostrar_planos"), texto: z.string().max(64).optional() }),
  z.object({ tipo: z.literal("url"), texto: z.string().min(1).max(64), url: z.string().url() }),
  z.object({ tipo: z.literal("plano"), planId: z.string().min(1), texto: z.string().max(64).optional() }),
]);
export type Botao = z.infer<typeof botaoSchema>;

export const stepInputSchema = z.object({
  gatilho: z.enum(GATILHOS),
  atrasoMinutos: z.number().int().min(0).max(60 * 24 * 60),
  texto: z.string().max(4000).default(""),
  midiaId: z.string().nullable().optional(),
  botoes: z.array(botaoSchema).max(8).default([]),
  ordem: z.number().int().min(0).default(0),
  ativo: z.boolean().default(true),
});

type StepRow = {
  id: string;
  botId: string;
  gatilho: string;
  atrasoMinutos: number;
  texto: string;
  midiaId: string | null;
  botoesJson: string;
  ordem: number;
  ativo: boolean;
};

export function stepView(s: StepRow) {
  let botoes: unknown = [];
  try {
    botoes = JSON.parse(s.botoesJson || "[]");
  } catch {
    botoes = [];
  }
  return {
    id: s.id,
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    texto: s.texto,
    midiaId: s.midiaId,
    botoes,
    ordem: s.ordem,
    ativo: s.ativo,
  };
}

const byOrder = (a: StepRow, b: StepRow) => a.atrasoMinutos - b.atrasoMinutos || a.ordem - b.ordem;

async function activeSteps(botId: string, gatilhos: Gatilho[]) {
  const rows = await prisma.flowStep.findMany({ where: { botId, ativo: true, gatilho: { in: [...gatilhos] } } });
  return rows.sort(byOrder);
}

async function cancelPending(where: { botId: string; telegramUserId: string; gatilhos: Gatilho[]; membershipId?: string }) {
  const rows = await prisma.followUp.findMany({
    where: {
      botId: where.botId,
      telegramUserId: where.telegramUserId,
      type: FLOW_TYPE,
      status: "pending",
      ...(where.membershipId ? { payloadJson: { contains: where.membershipId } } : {}),
    },
    select: { id: true, payloadJson: true },
  });
  const ids = rows
    .filter((r) => {
      try {
        return where.gatilhos.includes(JSON.parse(r.payloadJson).gatilho);
      } catch {
        return false;
      }
    })
    .map((r) => r.id);
  if (ids.length) await prisma.followUp.updateMany({ where: { id: { in: ids } }, data: { status: "cancelled" } });
  return ids.length;
}

async function schedule(botId: string, telegramUserId: string, steps: StepRow[], base: Date, extra: Record<string, unknown> = {}, sign = 1) {
  if (!steps.length) return 0;
  await prisma.followUp.createMany({
    data: steps.map((s) => ({
      botId,
      telegramUserId,
      type: FLOW_TYPE,
      runAt: new Date(base.getTime() + sign * s.atrasoMinutos * 60_000),
      payloadJson: JSON.stringify({ stepId: s.id, gatilho: s.gatilho, ...extra }),
    })),
  });
  return steps.length;
}

// ───────────────────────── Ganchos ─────────────────────────

/**
 * Chamado no /start. Reinicia a sequência do lead. Retorna true se enviou etapas "start"
 * imediatas (nesse caso a mensagem de boas-vindas padrão não é enviada).
 */
export async function onStartFlow(botId: string, chatId: number, opts: { sendImmediate?: boolean } = {}) {
  const steps = await activeSteps(botId, ["start", "apos_start", "sem_compra"]);
  if (!steps.length) return false;
  const userId = String(chatId);
  await cancelPending({ botId, telegramUserId: userId, gatilhos: ["start", "apos_start", "sem_compra"] });

  const immediate = steps.filter((s) => s.gatilho === "start" && s.atrasoMinutos === 0);
  const later = steps.filter((s) => !(s.gatilho === "start" && s.atrasoMinutos === 0));
  await schedule(botId, userId, later, new Date());

  if (!immediate.length || opts.sendImmediate === false) return false;
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return false;
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  for (const s of immediate) {
    const ok = await sendStep(tg.api, botId, chatId, s);
    if (!ok) break;
  }
  return true;
}

/** Chamado quando um pedido é pago: cancela "sem_compra" e agenda "apos_compra". */
export async function onPaidFlow(botId: string, telegramUserId: string) {
  const cancelled = await cancelPending({ botId, telegramUserId, gatilhos: ["sem_compra"] });
  const steps = await activeSteps(botId, ["apos_compra"]);
  const scheduled = await schedule(botId, telegramUserId, steps, new Date());
  return { cancelled, scheduled };
}

/** Chamado quando um acesso é criado/renovado: (re)agenda "vencendo" e "vencido". */
export async function onMembershipFlow(m: { id: string; botId: string; telegramUserId: string; expiresAt: Date }) {
  await cancelPending({
    botId: m.botId,
    telegramUserId: m.telegramUserId,
    gatilhos: ["vencendo", "vencido"],
    membershipId: m.id,
  });
  const steps = await activeSteps(m.botId, ["vencendo", "vencido"]);
  const extra = { membershipId: m.id, expiresAt: m.expiresAt.toISOString() };
  const now = Date.now();
  const vencendo = steps.filter(
    (s) => s.gatilho === "vencendo" && m.expiresAt.getTime() - s.atrasoMinutos * 60_000 > now,
  );
  const vencido = steps.filter((s) => s.gatilho === "vencido");
  await schedule(m.botId, m.telegramUserId, vencendo, m.expiresAt, extra, -1);
  await schedule(m.botId, m.telegramUserId, vencido, m.expiresAt, extra, 1);
}

// ───────────────────────── Envio ─────────────────────────

function keyboard(botoesJson: string) {
  let botoes: Botao[] = [];
  try {
    const parsed = z.array(botaoSchema).safeParse(JSON.parse(botoesJson || "[]"));
    botoes = parsed.success ? parsed.data : [];
  } catch {
    botoes = [];
  }
  if (!botoes.length) return undefined;
  const kb = new InlineKeyboard();
  for (const b of botoes) {
    if (b.tipo === "mostrar_planos") kb.text(b.texto || "Ver planos", "show_plans").row();
    else if (b.tipo === "url") kb.url(b.texto, b.url).row();
    else kb.text(b.texto || "Quero esse", `buy:${b.planId}:0`).row();
  }
  return kb;
}

/** Marca o lead como bloqueado e cancela tudo que estava agendado para ele neste bot. */
export async function markBlocked(botId: string, telegramUserId: string) {
  await prisma.lead.updateMany({ where: { botId, telegramUserId }, data: { status: "blocked" } });
  await prisma.followUp.updateMany({
    where: { botId, telegramUserId, status: "pending" },
    data: { status: "cancelled" },
  });
}

/** Envia uma etapa respeitando o rate limit. Retorna false se o usuário bloqueou o bot. */
export async function sendStep(api: Api, botId: string, chatId: number, step: StepRow) {
  const reply_markup = keyboard(step.botoesJson);
  try {
    await throttleSend(chatId);
    if (step.midiaId) {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(botId, [step.midiaId]);
      await sendLibraryMedia(api, chatId, items, { text: step.texto, replyMarkup: reply_markup });
    } else if (step.texto) {
      await api.sendMessage(chatId, step.texto, { parse_mode: "HTML", reply_markup });
    }
    return true;
  } catch (e) {
    if (isBlockedError(e)) {
      await markBlocked(botId, String(chatId));
      return false;
    }
    throw e;
  }
}

/** Executa um FollowUp flow_v2. Retorna "sent" | "skipped" | "blocked". */
export async function runFlowJob(job: { id: string; botId: string; telegramUserId: string; payloadJson: string; createdAt: Date }) {
  const payload = JSON.parse(job.payloadJson || "{}") as {
    stepId?: string;
    gatilho?: Gatilho;
    membershipId?: string;
    expiresAt?: string;
  };
  if (!payload.stepId) return "skipped" as const;
  const step = await prisma.flowStep.findUnique({ where: { id: payload.stepId } });
  if (!step || !step.ativo) return "skipped" as const;

  if (payload.gatilho === "sem_compra") {
    const paid = await prisma.order.count({
      where: { botId: job.botId, telegramUserId: job.telegramUserId, status: "paid", paidAt: { gte: job.createdAt } },
    });
    if (paid) return "skipped" as const;
  }
  if (payload.membershipId && (payload.gatilho === "vencendo" || payload.gatilho === "vencido")) {
    const m = await prisma.membership.findUnique({ where: { id: payload.membershipId } });
    // renovou (data mudou) ou foi removido: não manda
    if (!m || m.expiresAt.toISOString() !== payload.expiresAt) return "skipped" as const;
    if (payload.gatilho === "vencendo" && m.status !== "active") return "skipped" as const;
  }

  const lead = await prisma.lead.findFirst({
    where: { botId: job.botId, telegramUserId: job.telegramUserId },
    select: { status: true },
  });
  if (lead?.status === "blocked") return "skipped" as const;

  const bot = await prisma.bot.findUnique({ where: { id: job.botId } });
  if (!bot || !bot.isActive) return "skipped" as const;
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  const ok = await sendStep(tg.api, job.botId, Number(job.telegramUserId), step);
  return ok ? ("sent" as const) : ("blocked" as const);
}

const GATILHO_ORDER: Record<string, number> = Object.fromEntries(GATILHOS.map((g, i) => [g, i]));

export async function listFlow(botId: string) {
  const rows = await prisma.flowStep.findMany({ where: { botId } });
  return rows
    .sort((a, b) => GATILHO_ORDER[a.gatilho] - GATILHO_ORDER[b.gatilho] || byOrder(a, b))
    .map(stepView);
}

/** testar_fluxo: sem confirmar → prévia; com confirmar → envia toda a sequência agora (ignora atrasos). */
export async function testFlow(input: { botId: string; telegramUserId: string; gatilho?: Gatilho; confirmar: boolean }) {
  const steps = (await prisma.flowStep.findMany({
    where: { botId: input.botId, ativo: true, ...(input.gatilho ? { gatilho: input.gatilho } : {}) },
  })).sort((a, b) => GATILHO_ORDER[a.gatilho] - GATILHO_ORDER[b.gatilho] || byOrder(a, b));
  if (!steps.length) throw new Error("Nenhuma etapa ativa para testar");

  const preview = steps.map((s) => ({
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    texto: s.texto.slice(0, 200),
    temMidia: Boolean(s.midiaId),
  }));
  if (!input.confirmar) {
    return {
      preview: true,
      aviso: `Isso enviaria ${steps.length} mensagem(ns) AGORA para o Telegram ${input.telegramUserId}. Chame de novo com confirmar: true.`,
      etapas: preview,
    };
  }

  const bot = await prisma.bot.findUnique({ where: { id: input.botId } });
  if (!bot) throw new Error("Bot não encontrado");
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  let enviadas = 0;
  for (const s of steps) {
    const ok = await sendStep(tg.api, input.botId, Number(input.telegramUserId), s);
    if (!ok) return { enviadas, erro: "O usuário bloqueou o bot (ou nunca deu /start nele)" };
    enviadas += 1;
  }
  return { enviadas, total: steps.length };
}

/**
 * Rastreamento para insights (Fase 0). Tudo aqui é "melhor esforço": um erro ao gravar evento
 * NUNCA derruba o fluxo principal (envio, PIX, entrega). Só registra no console.
 */
import { prisma } from "./prisma";

export type TipoEvento =
  | "start"
  | "flow_enviado"
  | "flow_falhou"
  | "clique"
  | "pix_gerado"
  | "pix_pago"
  | "pix_expirado"
  | "bloqueou_bot"
  | "canal_entrou"
  | "canal_saiu"
  | "post_enviado"
  | "post_falhou"
  | "post_reacoes"
  | "ab_encerrado";

export type EventoInput = {
  tipo: TipoEvento;
  botId?: string | null;
  channelId?: string | null;
  telegramUserId?: string | null;
  stepId?: string | null;
  postId?: string | null;
  orderId?: string | null;
  valorCents?: number | null;
  quantidade?: number | null;
  origem?: string | null;
  meta?: Record<string, unknown> | null;
  createdAt?: Date;
};

function toData(e: EventoInput) {
  return {
    tipo: e.tipo,
    botId: e.botId ?? null,
    channelId: e.channelId ?? null,
    telegramUserId: e.telegramUserId ?? null,
    stepId: e.stepId ?? null,
    postId: e.postId ?? null,
    orderId: e.orderId ?? null,
    valorCents: e.valorCents ?? null,
    quantidade: e.quantidade ?? null,
    origem: e.origem ?? null,
    metaJson: e.meta ? JSON.stringify(e.meta) : null,
    ...(e.createdAt ? { createdAt: e.createdAt } : {}),
  };
}

export async function registrarEvento(e: EventoInput) {
  try {
    await prisma.event.create({ data: toData(e) });
  } catch (err) {
    console.error("[eventos]", e.tipo, err instanceof Error ? err.message : err);
  }
}

// ───────────────────────── Origem (/start payload) ─────────────────────────

/** "/start p_abc" → "p_abc"; "/start" → null. Só [A-Za-z0-9_-], até 64 (regra do Telegram). */
export function parseStartPayload(text: string | null | undefined) {
  const m = /^\/start(?:@\w+)?\s+(\S+)/.exec(text || "");
  if (!m) return null;
  const p = m[1].replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return p || null;
}

const POST_PREFIX = "p_";

/** Payload do link de um post de canal. */
export function postOrigem(postId: string) {
  return `${POST_PREFIX}${postId}`.slice(0, 64);
}

export function postIdFromOrigem(origem: string | null | undefined) {
  return origem?.startsWith(POST_PREFIX) ? origem.slice(POST_PREFIX.length) || null : null;
}

/**
 * Troca o payload genérico dos links de bot do post (?start=previas / ?start=previa / ?start=)
 * pelo código do próprio post, para saber quantos /start cada post gerou.
 * Payloads personalizados (qualquer outro valor) ficam como estão.
 */
export function tagPostLinks(message: string, postId: string) {
  const payload = postOrigem(postId);
  return message.replace(
    /(https:\/\/t\.me\/[A-Za-z0-9_]+)\?start=(previas?)?(?=["'&\s<]|$)/g,
    (_m, base: string) => `${base}?start=${payload}`,
  );
}

// ───────────────────────── Atribuição ─────────────────────────

/** Último /start (com origem) e última etapa de fluxo enviada antes de agora, para este lead neste bot. */
export async function atribuicao(botId: string, telegramUserId: string) {
  try {
    const [start, etapa] = await Promise.all([
      prisma.event.findFirst({
        where: { botId, telegramUserId, tipo: "start", origem: { not: null } },
        orderBy: { createdAt: "desc" },
        select: { origem: true },
      }),
      prisma.event.findFirst({
        where: { botId, telegramUserId, tipo: "flow_enviado" },
        orderBy: { createdAt: "desc" },
        select: { stepId: true },
      }),
    ]);
    return { origem: start?.origem ?? null, stepId: etapa?.stepId ?? null };
  } catch {
    return { origem: null, stepId: null };
  }
}

// ───────────────────────── Pontos de gravação ─────────────────────────

/** /start: grava o evento e a origem do lead (primeiro toque em Lead.source). */
export async function registrarStart(input: { botId: string; telegramUserId: string; text: string | null | undefined }) {
  const payload = parseStartPayload(input.text);
  // "Gerenciar bot" na conversa do x1: é o dono da conta conectada, não um lead
  if (/^bizChat\d+$/.test(payload || "")) return;
  // Clique rastreado do /go (c_<clique>): liga o clique ao usuário e usa o slug do link como origem
  const { clickIdFromPayload, vincularClique, dispararConversao } = await import("./tracking");
  const clickId = clickIdFromPayload(payload);
  const click = clickId ? await vincularClique(clickId, { telegramUserId: input.telegramUserId, botId: input.botId }) : null;
  // código de clique de outra pessoa (link repassado) não vira origem
  const origem = clickId ? click?.slug ?? null : payload;
  const postId = postIdFromOrigem(origem);
  let channelId: string | null = null;
  try {
    if (postId) {
      const post = await prisma.channelPost.findUnique({ where: { id: postId }, select: { channelId: true } });
      channelId = post?.channelId ?? null;
    }
    if (origem) {
      await prisma.lead.updateMany({
        where: { botId: input.botId, telegramUserId: input.telegramUserId, source: null },
        data: { source: origem },
      });
    }
  } catch (err) {
    console.error("[eventos] origem do start", err instanceof Error ? err.message : err);
  }
  await registrarEvento({
    tipo: "start",
    botId: input.botId,
    telegramUserId: input.telegramUserId,
    origem,
    postId: channelId ? postId : null,
    channelId,
    meta: click ? { clickId: click.id } : null,
  });

  // Conversão "start": 1ª vez neste bot, ou quando chega de um clique novo de anúncio
  try {
    const starts = await prisma.event.count({
      where: { botId: input.botId, telegramUserId: input.telegramUserId, tipo: "start" },
    });
    if (starts <= 1 || click) {
      // depois da resposta: o envio ao Meta não atrasa a primeira mensagem do bot
      const { depoisDaResposta } = await import("./travas");
      const eventTime = new Date();
      await depoisDaResposta(() =>
        dispararConversao({ tipo: "start", botId: input.botId, telegramUserId: input.telegramUserId, clickId: click?.id ?? null, eventTime }),
      );
    }
  } catch (err) {
    console.error("[tracking] start", err instanceof Error ? err.message : err);
  }
}

/** PIX pago: copia origem/etapa do pix_gerado do mesmo pedido e mede o tempo até pagar. */
export async function registrarPixPago(order: {
  id: string;
  botId: string;
  telegramUserId: string;
  amountCents: number;
  type: string;
  planId: string;
  createdAt: Date;
  paidAt?: Date | null;
}) {
  let gerado: { origem: string | null; stepId: string | null } | null = null;
  try {
    gerado = await prisma.event.findFirst({
      where: { orderId: order.id, tipo: "pix_gerado" },
      select: { origem: true, stepId: true },
    });
  } catch {
    gerado = null;
  }
  const paidAt = order.paidAt ?? new Date();
  await registrarEvento({
    tipo: "pix_pago",
    botId: order.botId,
    telegramUserId: order.telegramUserId,
    orderId: order.id,
    valorCents: order.amountCents,
    origem: gerado?.origem ?? null,
    stepId: gerado?.stepId ?? null,
    meta: {
      tipoPedido: order.type,
      planId: order.planId,
      minutosAtePagar: Math.max(0, Math.round((paidAt.getTime() - order.createdAt.getTime()) / 60000)),
    },
  });
  const { dispararConversao } = await import("./tracking");
  await dispararConversao({
    tipo: "compra",
    botId: order.botId,
    telegramUserId: order.telegramUserId,
    orderId: order.id,
    valorCents: order.amountCents,
    planId: order.planId,
    eventTime: paidAt,
  });
}

/** Reações de um post de canal (update message_reaction_count). Guarda o total do momento. */
export async function registrarReacoes(
  botId: string,
  upd: { chat?: { id?: number | string }; message_id?: number; reactions?: { type?: { type?: string; emoji?: string; custom_emoji_id?: string }; total_count?: number }[] },
) {
  try {
    const chatId = String(upd.chat?.id ?? "");
    const messageId = upd.message_id;
    if (!chatId || typeof messageId !== "number") return;
    const channel = await prisma.channel.findFirst({ where: { botId, chatId }, select: { id: true } });
    if (!channel) return;
    const posts = await prisma.channelPost.findMany({
      where: { channelId: channel.id, status: "sent", sentAt: { gte: new Date(Date.now() - 90 * 86400_000) } },
      select: { id: true, telegramMessageIdsJson: true },
    });
    const post = posts.find((p) => {
      try {
        return (JSON.parse(p.telegramMessageIdsJson || "[]") as unknown[]).includes(messageId);
      } catch {
        return false;
      }
    });
    const porTipo: Record<string, number> = {};
    let total = 0;
    for (const r of upd.reactions || []) {
      const key = r.type?.emoji || (r.type?.type === "paid" ? "⭐" : r.type?.type) || "?";
      const n = Number(r.total_count || 0);
      porTipo[key] = (porTipo[key] || 0) + n;
      total += n;
    }
    await registrarEvento({
      tipo: "post_reacoes",
      botId,
      channelId: channel.id,
      postId: post?.id ?? null,
      quantidade: total,
      meta: { messageId, porTipo },
    });
  } catch (err) {
    console.error("[eventos] reações", err instanceof Error ? err.message : err);
  }
}

/**
 * Recuperação de PIX: sequência de mensagens para quem gerou PIX e não pagou.
 * A configuração de cada bot fica numa Automation com triggerType "pix_unpaid"
 * (graphJson = config, isActive = ligada). Sem config salva, vale DEFAULT_RECOVERY,
 * que reproduz o comportamento antigo (lembretes de 10/20 min + desconto ao vencer).
 */
import { z } from "zod";
import { limitarDesconto, textoPlanosPadrao } from "./botoes";
import { atrasoTxt } from "./flow-jornada";
import { MAX_ETAPAS } from "./recuperacao-editor";
import { botoesPix, copiaNoBotao } from "./pix-botao";
import { prisma } from "./prisma";

export const RECOVERY_TRIGGER = "pix_unpaid";
/** Etapas antes do PIX vencer (canceladas quando ele vence ou é pago). */
export const TYPE_BEFORE = "pix_recovery";
/** Etapas depois do PIX vencer (continuam após o vencimento, param se pagar). */
export const TYPE_AFTER = "pix_recovery_late";

export const recoveryStepSchema = z.object({
  id: z.string().min(1).max(40),
  when: z.enum(["after_pix", "after_expiry"]),
  delayMinutes: z.number().int().min(0).max(60 * 24 * 7),
  text: z.string().max(3500).default(""),
  mediaUrl: z.string().url().nullable().optional(),
  mediaType: z.enum(["photo", "video"]).nullable().optional(),
  /** Mídia da Biblioteca do bot (alternativa ao upload do painel) */
  mediaId: z.string().nullable().optional(),
  /** Mídia coberta de faíscas até a pessoa tocar (has_spoiler) */
  spoiler: z.boolean().default(true),
  /** Mídia sem encaminhar nem salvar (protect_content) */
  protegerConteudo: z.boolean().default(true),
  pixButtons: z.boolean().default(false),
  showPlans: z.boolean().default(false),
  discountPct: z.number().int().min(0).max(90).nullable().optional(),
});

export const recoveryConfigSchema = z.object({
  enabled: z.boolean(),
  steps: z.array(recoveryStepSchema).max(MAX_ETAPAS),
});

export type RecoveryStep = z.infer<typeof recoveryStepSchema>;
export type RecoveryConfig = z.infer<typeof recoveryConfigSchema>;

export const DEFAULT_RECOVERY: RecoveryConfig = {
  enabled: true,
  steps: [
    {
      id: "lembrete",
      when: "after_pix",
      delayMinutes: 10,
      text: "⏰ Lembrete: seu PIX de {valor} ainda está pendente.\n\nPague agora para liberar o acesso.",
      spoiler: true,
      protegerConteudo: true,
      pixButtons: true,
      showPlans: false,
      discountPct: null,
    },
    {
      id: "ultima",
      when: "after_pix",
      delayMinutes: 20,
      text: "🔥 Última chance! O PIX de {valor} expira em breve.\n\nToque em Verificar após pagar.",
      spoiler: true,
      protegerConteudo: true,
      pixButtons: true,
      showPlans: false,
      discountPct: null,
    },
    {
      id: "desconto",
      when: "after_expiry",
      delayMinutes: 0,
      text: "😉 Seu PIX venceu, mas separei 10% de desconto pra você. Escolha:",
      spoiler: true,
      protegerConteudo: true,
      pixButtons: false,
      showPlans: true,
      discountPct: 10,
    },
  ],
};

export async function getRecovery(botId: string) {
  const row = await prisma.automation.findFirst({
    where: { botId, triggerType: RECOVERY_TRIGGER },
    orderBy: { createdAt: "asc" },
  });
  if (!row) return { config: DEFAULT_RECOVERY, saved: false as const, versao: null };
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(row.graphJson || "{}");
  } catch {
    // config corrompida: volta ao padrão
  }
  const steps = recoveryConfigSchema.shape.steps.safeParse((parsed as { steps?: unknown })?.steps);
  return {
    config: { enabled: row.isActive, steps: steps.success ? steps.data : DEFAULT_RECOVERY.steps },
    saved: true as const,
    /** muda a cada salvar: o painel usa para não gravar por cima do que não viu */
    versao: row.updatedAt?.toISOString() ?? null,
  };
}

const NOME_GATILHO: Record<string, string> = {
  start: "no /start",
  apos_start: "depois do /start",
  sem_compra: "sem compra",
  apos_compra: "depois da compra",
  vencendo: "acesso vencendo",
  vencido: "acesso vencido",
  x1: "no x1",
};

/** Onde o fluxo do bot usa cada mídia (etapas, rascunhos, teste A/B e a mensagem do /start). */
export async function midiasNoFluxo(botId: string) {
  const [bot, etapas] = await Promise.all([
    prisma.bot.findUnique({ where: { id: botId }, select: { startMediaId: true } }),
    prisma.flowStep.findMany({
      where: { botId },
      orderBy: [{ gatilho: "asc" }, { atrasoMinutos: "asc" }, { atrasoSegundos: "asc" }],
      select: { gatilho: true, atrasoMinutos: true, atrasoSegundos: true, midiaId: true, rascunhoJson: true, abJson: true },
    }),
  ]);
  const usos: Record<string, string[]> = {};
  const usar = (id: string | null | undefined, onde: string) => {
    if (id) (usos[id] ??= []).push(onde);
  };
  const midiaDe = (json: string | null) => {
    try {
      return (JSON.parse(json || "{}") as { midiaId?: string | null } | null)?.midiaId;
    } catch {
      return null;
    }
  };
  usar(bot?.startMediaId, "mensagem do /start");
  for (const e of etapas) {
    const onde = `fluxo ${NOME_GATILHO[e.gatilho] ?? e.gatilho}, ${atrasoTxt(e)}`;
    for (const id of new Set([e.midiaId, midiaDe(e.rascunhoJson), midiaDe(e.abJson)])) usar(id, onde);
  }
  return usos;
}

export async function saveRecovery(botId: string, config: RecoveryConfig) {
  const existing = await prisma.automation.findFirst({
    where: { botId, triggerType: RECOVERY_TRIGGER },
    orderBy: { createdAt: "asc" },
  });
  const data = {
    name: "Recuperação de PIX",
    isActive: config.enabled,
    graphJson: JSON.stringify({ steps: config.steps }),
  };
  if (existing) {
    await prisma.automation.update({ where: { id: existing.id }, data });
  } else {
    await prisma.automation.create({ data: { ...data, botId, triggerType: RECOVERY_TRIGGER } });
  }
  return getRecovery(botId);
}

/** O lead já gerou outro PIX depois deste neste bot: a recuperação é só do mais novo. */
export async function temPixMaisNovo(botId: string, telegramUserId: string, criadoEm: Date) {
  return (await prisma.order.count({ where: { botId, telegramUserId, createdAt: { gt: criadoEm } } })) > 0;
}

/** Agenda a sequência para um PIX recém-gerado e cancela a de PIX anteriores da mesma pessoa. */
export async function scheduleRecovery(input: {
  botId: string;
  orderId: string;
  telegramUserId: string;
  /** desconto com que o PIX foi gerado: a recuperação nunca oferece menos que ele */
  descontoPct?: number;
}) {
  const order = await prisma.order.findUnique({ where: { id: input.orderId } });
  if (!order || (await temPixMaisNovo(input.botId, input.telegramUserId, order.createdAt))) return;

  await prisma.followUp.updateMany({
    where: {
      botId: input.botId,
      telegramUserId: input.telegramUserId,
      status: "pending",
      type: { in: [TYPE_BEFORE, TYPE_AFTER, "pix_reminder", "downsell"] },
      NOT: { orderId: input.orderId },
    },
    data: { status: "cancelled" },
  });

  const { config } = await getRecovery(input.botId);
  if (!config.enabled || !config.steps.length) return;

  const base = order.createdAt.getTime();
  const expiry = (order.expiresAt || new Date(base + 30 * 60 * 1000)).getTime();

  await prisma.followUp.createMany({
    data: config.steps.map((s) => ({
      botId: input.botId,
      orderId: input.orderId,
      telegramUserId: input.telegramUserId,
      type: s.when === "after_expiry" ? TYPE_AFTER : TYPE_BEFORE,
      runAt: new Date((s.when === "after_expiry" ? expiry : base) + s.delayMinutes * 60 * 1000),
      payloadJson: JSON.stringify({ step: s, ...(input.descontoPct ? { descontoDoPedido: input.descontoPct } : {}) }),
    })),
  });
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function fill(text: string, vars: Record<string, string>) {
  return text.replace(/\{(valor|plano|nome)\}/g, (_, k: string) => escapeHtml(vars[k] ?? ""));
}

type Tg = {
  api: {
    sendMessage: (chatId: number, text: string, other?: Record<string, unknown>) => Promise<unknown>;
    sendPhoto: (chatId: number, photo: string, other?: Record<string, unknown>) => Promise<unknown>;
    sendVideo: (chatId: number, video: string, other?: Record<string, unknown>) => Promise<unknown>;
  };
};

/** Envia uma etapa. Retorna false se a etapa não deve mais ser enviada. */
export async function sendRecoveryStep(input: {
  tg: Tg;
  chatId: number;
  botId: string;
  step: RecoveryStep;
  /** desconto que o pedido já tinha */
  descontoDoPedido?: number;
  order: {
    id: string;
    status: string;
    amountCents: number;
    createdAt: Date;
    expiresAt?: Date | null;
    pixCopyPaste: string | null;
    plan: { name: string } | null;
  };
}) {
  const { tg, chatId, step, order, botId } = input;

  // Comprou algo depois deste PIX, aqui ou em outro bot do funil? Então não cobra mais.
  const { funnelSiblings } = await import("./flow-steps");
  const paidAfter = await prisma.order.count({
    where: {
      botId: { in: [botId, ...(await funnelSiblings(botId))] },
      telegramUserId: String(chatId),
      status: "paid",
      paidAt: { gte: order.createdAt },
    },
  });
  if (order.status === "paid" || paidAfter > 0) return false;
  if (await temPixMaisNovo(botId, String(chatId), order.createdAt)) return false;
  // o cron de 1 minuto pode chegar antes de o pedido virar "expired": vale também o horário do vencimento
  const venceu = order.status !== "pending" || Boolean(order.expiresAt && order.expiresAt.getTime() <= Date.now());
  if (step.when === "after_pix" && venceu) return false;

  const { formatBRL } = await import("./amplopay");
  const lead = await prisma.lead.findFirst({
    where: { botId, telegramUserId: String(chatId) },
    select: { firstName: true, status: true },
  });
  if (lead?.status === "blocked") return false;
  const text = fill(step.text || "", {
    valor: formatBRL(order.amountCents),
    plano: order.plan?.name || "",
    nome: lead?.firstName || "amor",
  });

  const pixLive = step.pixButtons && !venceu;
  const kb = pixLive ? botoesPix(order, { copiar: "📋 Copiar PIX", verificar: "🔎 Já paguei" }) : undefined;
  const extra = { parse_mode: "HTML", ...(kb ? { reply_markup: kb } : {}) };

  // Planos sem mídia: o próprio texto vira o cabeçalho da lista de planos.
  const textGoesInPlans = step.showPlans && !step.mediaUrl && !step.mediaId && !pixLive;

  let sentLibrary = false;
  if (step.mediaId) {
    try {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(botId, [step.mediaId]);
      await sendLibraryMedia(tg.api as never, chatId, items, {
        text,
        replyMarkup: kb,
        spoiler: step.spoiler,
        proteger: step.protegerConteudo,
      });
      sentLibrary = true;
    } catch (e) {
      console.error("[pix-recovery] mídia da biblioteca falhou, enviando só texto", e);
    }
  }

  if (sentLibrary) {
    // já foi com a legenda
  } else if (step.mediaUrl) {
    const midia = {
      caption: text.slice(0, 1024) || undefined,
      ...extra,
      ...(step.spoiler ? { has_spoiler: true } : {}),
      ...(step.protegerConteudo ? { protect_content: true } : {}),
    };
    if (step.mediaType === "video") await tg.api.sendVideo(chatId, step.mediaUrl, midia);
    else await tg.api.sendPhoto(chatId, step.mediaUrl, midia);
  } else if (text && !textGoesInPlans) {
    await tg.api.sendMessage(chatId, text, extra);
  }

  // o botão já copia; o código só vai por escrito se não couber nele
  if (pixLive && order.pixCopyPaste && !copiaNoBotao(order.pixCopyPaste)) {
    await tg.api.sendMessage(chatId, `<pre>${escapeHtml(order.pixCopyPaste)}</pre>`, { parse_mode: "HTML" });
  }

  if (step.showPlans) {
    const { sendPlans } = await import("./funnel");
    const plain = text.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    // o desconto nunca volta atrás: vale o maior entre o da etapa e o que o pedido já tinha
    const discountPct = Math.max(step.discountPct || 0, limitarDesconto(input.descontoDoPedido));
    await sendPlans(botId, chatId, {
      discountPct,
      prefix: textGoesInPlans && plain ? plain : textoPlanosPadrao(discountPct),
    });
  }
  return true;
}

/** Quem gerou PIX neste bot nos últimos `days` dias e não pagou nada desde então. */
export async function pixUnpaidTargets(botId: string, days: number) {
  const since = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
  const unpaid = await prisma.order.findMany({
    where: { botId, status: { in: ["pending", "expired"] }, createdAt: { gte: since } },
    select: { telegramUserId: true, telegramUsername: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  const paid = await prisma.order.findMany({
    where: { botId, status: "paid", createdAt: { gte: since } },
    select: { telegramUserId: true },
  });
  const paidSet = new Set(paid.map((p) => p.telegramUserId));
  const seen = new Map<string, { telegramUserId: string; telegramUsername: string | null }>();
  for (const o of unpaid) {
    if (paidSet.has(o.telegramUserId) || seen.has(o.telegramUserId)) continue;
    seen.set(o.telegramUserId, { telegramUserId: o.telegramUserId, telegramUsername: o.telegramUsername });
  }
  return [...seen.values()];
}

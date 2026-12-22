import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deleteBotWebhook, getWebhookInfo, setBotWebhook } from "@/lib/telegram";
import { resolveLibraryMedia } from "@/lib/media/library";
import { botoesDoStart, EFEITO_IDS, MAX_BOTOES } from "@/lib/botoes";
import { botaoSchema, validateRefs } from "@/lib/flow-steps";
import { MAX_AUTO_RESPOSTA } from "@/lib/auto-resposta-texto";
import { MAX_CARENCIA_H } from "@/lib/quiet-hours";
import { botFlowSchema, parseBotFlow, seedFlowFromBot } from "@/lib/bot-flow";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  startMessage: z.string().optional(),
  startMediaId: z.string().min(1).nullable().optional(),
  startSpoiler: z.boolean().optional(),
  startProtegerConteudo: z.boolean().optional(),
  startApagarAposSegundos: z.number().int().min(5).max(3600).nullable().optional(),
  /** null volta ao botão único (ctaText/ctaUrl) */
  startBotoes: z.array(botaoSchema).max(MAX_BOTOES).nullable().optional(),
  startEfeito: z.enum(EFEITO_IDS).nullable().optional(),
  /** vazio ou null desliga */
  autoRespostaTexto: z.string().trim().max(MAX_AUTO_RESPOSTA).nullable().optional(),
  autoRespostaPixTexto: z.string().trim().max(MAX_AUTO_RESPOSTA).nullable().optional(),
  isActive: z.boolean().optional(),
  registerWebhook: z.boolean().optional(),
  ctaEnabled: z.boolean().optional(),
  ctaText: z.string().optional(),
  ctaUrl: z.string().url().nullable().optional(),
  quietEnabled: z.boolean().optional(),
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  quietGraceHours: z.number().int().min(0).max(MAX_CARENCIA_H).optional(),
  notifyChatId: z.string().nullable().optional(),
  externalWebhookUrl: z.string().nullable().optional(),
  ignoreRepeatedStart: z.boolean().optional(),
  modeloId: z.string().min(1).nullable().optional(),
  mode: z.enum(["guided", "flow"]).optional(),
  flowGraph: z.union([z.string(), botFlowSchema]).optional().nullable(),
});

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({
    where: { id },
    include: {
      channels: true,
      automations: { orderBy: { updatedAt: "desc" } },
      plans: {
        where: { isActive: true },
        orderBy: { priceCents: "asc" },
        include: { channel: { select: { id: true, title: true } } },
      },
      _count: { select: { memberships: true } },
    },
  });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  let webhook = null;
  try {
    webhook = await getWebhookInfo(bot.tokenEnc);
  } catch {
    webhook = null;
  }

  const plans = bot.plans.map((p) => ({
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    durationDays: p.durationDays,
    channelTitle: p.channel?.title || null,
  }));

  let flow = parseBotFlow(bot.flowGraph);
  if (!flow) {
    const activeAuto = bot.automations.find((a) => a.isActive) || bot.automations[0];
    flow = seedFlowFromBot({
      startMessage: activeAuto?.startMessage || bot.startMessage,
      ctaText: activeAuto?.ctaText || bot.ctaText,
      ctaEnabled: bot.ctaEnabled,
      planIds: plans.map((p) => p.id),
    });
  }

  return NextResponse.json({
    id: bot.id,
    name: bot.name,
    username: bot.username,
    isActive: bot.isActive,
    startMessage: bot.startMessage,
    startMediaId: bot.startMediaId,
    startSpoiler: bot.startSpoiler,
    startProtegerConteudo: bot.startProtegerConteudo,
    startApagarAposSegundos: bot.startApagarAposSegundos,
    startBotoes: botoesDoStart(bot),
    startEfeito: bot.startEfeito,
    quietEnabled: bot.quietEnabled,
    quietStart: bot.quietStart,
    quietEnd: bot.quietEnd,
    quietGraceHours: bot.quietGraceHours,
    autoRespostaTexto: bot.autoRespostaTexto,
    autoRespostaPixTexto: bot.autoRespostaPixTexto,
    ctaEnabled: bot.ctaEnabled,
    ctaText: bot.ctaText,
    mode: bot.mode,
    flowGraph: bot.flowGraph,
    flow,
    channels: bot.channels,
    memberships: bot._count.memberships,
    automations: bot.automations.map((a) => ({
      id: a.id,
      name: a.name,
      syntrexId: a.syntrexId,
      isActive: a.isActive,
      triggerType: a.triggerType,
      executions: a.executions,
      startMessage: a.startMessage,
      ctaText: a.ctaText,
      updatedAt: a.updatedAt,
    })),
    plans,
    webhook,
  });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  // a mídia do /start precisa ser deste bot e estar pronta (o file_id não vale em outro bot)
  if (parsed.data.startMediaId && parsed.data.startMediaId !== bot.startMediaId) {
    try {
      await resolveLibraryMedia(id, [parsed.data.startMediaId]);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Mídia inválida" }, { status: 400 });
    }
  }

  if (parsed.data.startBotoes?.length) {
    try {
      await validateRefs(id, [{ botoes: parsed.data.startBotoes, ...{ texto: "/start" } }]);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Botão inválido" }, { status: 400 });
    }
  }

  const { registerWebhook: _rw, flowGraph, startBotoes, ...rest } = parsed.data;
  let flowGraphStr: string | undefined | null = undefined;
  if (flowGraph === null) flowGraphStr = null;
  else if (typeof flowGraph === "string") flowGraphStr = flowGraph;
  else if (flowGraph) flowGraphStr = JSON.stringify(flowGraph);

  const updated = await prisma.bot.update({
    where: { id },
    data: {
      ...rest,
      ...(startBotoes !== undefined ? { startBotoesJson: startBotoes && JSON.stringify(startBotoes) } : {}),
      ...(flowGraph !== undefined ? { flowGraph: flowGraphStr } : {}),
    },
  });

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  if (parsed.data.registerWebhook) {
    await setBotWebhook(
      bot.tokenEnc,
      `${appUrl}/api/webhooks/telegram/${bot.id}`,
      bot.webhookSecret,
    );
  }

  if (parsed.data.isActive === false) {
    try {
      await deleteBotWebhook(bot.tokenEnc);
    } catch {
      // ignore
    }
  }

  return NextResponse.json({
    id: updated.id,
    name: updated.name,
    isActive: updated.isActive,
    startMessage: updated.startMessage,
    ctaEnabled: updated.ctaEnabled,
    ctaText: updated.ctaText,
    ctaUrl: updated.ctaUrl,
    quietEnabled: updated.quietEnabled,
    quietStart: updated.quietStart,
    quietEnd: updated.quietEnd,
    quietGraceHours: updated.quietGraceHours,
    autoRespostaTexto: updated.autoRespostaTexto,
    autoRespostaPixTexto: updated.autoRespostaPixTexto,
    mode: updated.mode,
    flowGraph: updated.flowGraph,
  });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  try {
    await deleteBotWebhook(bot.tokenEnc);
  } catch {
    // ignore
  }
  await prisma.bot.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

import { InlineKeyboard } from "grammy";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { formatBRL } from "./amplopay";
import { logMessage } from "./conversations";
import {
  BotFlow,
  FlowStep,
  computeRunAt,
  getNextSequentialStepId,
  getStep,
  getStepTiming,
  parseBotFlow,
} from "./bot-flow";

async function loadFlow(botId: string): Promise<{ bot: any; flow: BotFlow } | null> {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot || bot.mode !== "flow") return null;
  const flow = parseBotFlow(bot.flowGraph);
  if (!flow) return null;
  return { bot, flow };
}

function buildKeyboard(step: Extract<FlowStep, { type: "message" }>, flow: BotFlow) {
  const kb = new InlineKeyboard();
  for (const btn of step.buttons || []) {
    if (btn.action === "url" && btn.url) {
      kb.url(btn.label, btn.url).row();
      continue;
    }
    if (btn.action === "buy_plan" && btn.planId) {
      kb.text(btn.label, `buy:${btn.planId}:0`).row();
      continue;
    }
    if (btn.action === "show_plans") {
      kb.text(btn.label, "flow:plans").row();
      continue;
    }
    const nextId = btn.nextStepId || getNextSequentialStepId(flow, step.id);
    if (nextId) kb.text(btn.label, `flow:next:${nextId}`).row();
  }
  return kb;
}

async function sendMedia(
  tg: ReturnType<typeof createTelegramClient>,
  chatId: number,
  step: Extract<FlowStep, { type: "message" }>,
  kb: InlineKeyboard,
) {
  const caption = step.text || undefined;
  const hasButtons = Boolean((kb as any).inline_keyboard?.length);
  const opts: any = {
    caption,
    parse_mode: "HTML",
    reply_markup: hasButtons ? kb : undefined,
  };
  const hasVisual =
    Boolean(step.mediaUrl) &&
    (step.mediaType === "photo" || step.mediaType === "video" || step.mediaType === "document");
  const hasAudio = Boolean(step.audioUrl);
  // Se tem áudio ou (visual + texto), botões vão na última mensagem
  const attachOnVisual = hasVisual && !hasAudio && !step.text;

  if (step.mediaType === "photo" && step.mediaUrl) {
    await tg.api.sendPhoto(chatId, step.mediaUrl, {
      caption: attachOnVisual ? caption : undefined,
      parse_mode: attachOnVisual && caption ? "HTML" : undefined,
      reply_markup: attachOnVisual && hasButtons ? kb : undefined,
    });
  } else if (step.mediaType === "video" && step.mediaUrl) {
    await tg.api.sendVideo(chatId, step.mediaUrl, {
      caption: attachOnVisual ? caption : undefined,
      parse_mode: attachOnVisual && caption ? "HTML" : undefined,
      reply_markup: attachOnVisual && hasButtons ? kb : undefined,
    });
  } else if (step.mediaType === "document" && step.mediaUrl) {
    await tg.api.sendDocument(chatId, step.mediaUrl, {
      caption: attachOnVisual ? caption : undefined,
      parse_mode: attachOnVisual && caption ? "HTML" : undefined,
      reply_markup: attachOnVisual && hasButtons ? kb : undefined,
    });
  }

  if (hasAudio && step.audioUrl) {
    const { ehAudioDeVoz } = await import("./flow-steps");
    const enviar = ehAudioDeVoz(step.audioUrl) ? tg.api.sendVoice.bind(tg.api) : tg.api.sendAudio.bind(tg.api);
    await enviar(chatId, step.audioUrl, {
      caption: step.text || undefined,
      parse_mode: step.text ? "HTML" : undefined,
      reply_markup: hasButtons ? kb : undefined,
    });
    return;
  }

  if (hasVisual && step.text) {
    await tg.api.sendMessage(chatId, step.text, {
      parse_mode: "HTML",
      reply_markup: hasButtons ? kb : undefined,
    });
    return;
  }

  if (!hasVisual) {
    await tg.api.sendMessage(chatId, step.text || "…", {
      parse_mode: "HTML",
      reply_markup: hasButtons ? kb : undefined,
    });
  }
}

async function scheduleFlowStep(input: {
  botId: string;
  telegramUserId: string;
  stepId: string;
  runAt: Date;
  journeyStartedAt: Date;
}) {
  const runAt = input.runAt.getTime() <= Date.now() + 1500
    ? new Date(Date.now() + 1500)
    : input.runAt;

  await prisma.followUp.create({
    data: {
      botId: input.botId,
      telegramUserId: input.telegramUserId,
      type: "flow_step",
      runAt,
      payloadJson: JSON.stringify({
        stepId: input.stepId,
        journeyStartedAt: input.journeyStartedAt.toISOString(),
      }),
      status: "pending",
    },
  });
}

async function maybeScheduleNext(input: {
  botId: string;
  chatId: number;
  currentStepId: string;
  flow: BotFlow;
  journeyStartedAt: Date;
}) {
  const nextId = getNextSequentialStepId(input.flow, input.currentStepId);
  if (!nextId) return;
  const next = getStep(input.flow, nextId);
  if (!next || next.type === "schedule") return;

  const timing = getStepTiming(next);
  if (timing.mode === "manual") return;

  const runAt = computeRunAt({
    timing,
    journeyStartedAt: input.journeyStartedAt,
    now: new Date(),
  });
  if (!runAt) return;

  await scheduleFlowStep({
    botId: input.botId,
    telegramUserId: String(input.chatId),
    stepId: nextId,
    runAt,
    journeyStartedAt: input.journeyStartedAt,
  });
}

export async function runFlowStep(input: {
  botId: string;
  chatId: number;
  stepId: string;
  username?: string;
  journeyStartedAt?: Date | string | null;
}) {
  const loaded = await loadFlow(input.botId);
  if (!loaded) return false;
  const { bot, flow } = loaded;
  const step = getStep(flow, input.stepId);
  if (!step) return false;

  const journeyStartedAt = input.journeyStartedAt
    ? new Date(input.journeyStartedAt)
    : new Date();

  // wait legado (se ainda existir no JSON)
  if (step.type === "wait") {
    const nextId = getNextSequentialStepId(flow, step.id);
    if (!nextId) return true;
    await scheduleFlowStep({
      botId: input.botId,
      telegramUserId: String(input.chatId),
      stepId: nextId,
      runAt: new Date(Date.now() + step.seconds * 1000),
      journeyStartedAt,
    });
    return true;
  }

  if (step.type === "schedule") return false;

  const tg = createTelegramClient(bot.tokenEnc);

  if (step.type === "message") {
    const kb = buildKeyboard(step, flow);
    await sendMedia(tg, input.chatId, step, kb);
    await logMessage({
      botId: input.botId,
      telegramUserId: String(input.chatId),
      telegramUsername: input.username,
      direction: "bot",
      text: step.text || "[mídia flow]",
    });
    await maybeScheduleNext({
      botId: input.botId,
      chatId: input.chatId,
      currentStepId: step.id,
      flow,
      journeyStartedAt,
    });
    return true;
  }

  if (step.type === "plans") {
    const where =
      step.planIds.length > 0
        ? { botId: input.botId, isActive: true, id: { in: step.planIds } }
        : { botId: input.botId, isActive: true };
    const plans = await prisma.plan.findMany({
      where,
      orderBy: { priceCents: "asc" },
    });
    if (!plans.length) {
      await tg.api.sendMessage(input.chatId, "Nenhum plano ativo no momento.");
      return true;
    }
    const kb = new InlineKeyboard();
    const lines = [step.title || "Escolha um plano:"];
    for (const p of plans) {
      const label = `${p.name} — ${formatBRL(p.priceCents)}`;
      lines.push(`• ${label}`);
      kb.text(label, `buy:${p.id}:0`).row();
    }
    await tg.api.sendMessage(input.chatId, lines.join("\n"), { reply_markup: kb });
    await logMessage({
      botId: input.botId,
      telegramUserId: String(input.chatId),
      telegramUsername: input.username,
      direction: "bot",
      text: lines.join("\n"),
    });
    await maybeScheduleNext({
      botId: input.botId,
      chatId: input.chatId,
      currentStepId: step.id,
      flow,
      journeyStartedAt,
    });
    return true;
  }

  return false;
}

export async function startBotFlow(botId: string, chatId: number, username?: string) {
  const loaded = await loadFlow(botId);
  if (!loaded) return false;
  const journeyStartedAt = new Date();
  return runFlowStep({
    botId,
    chatId,
    stepId: loaded.flow.entryStepId,
    username,
    journeyStartedAt,
  });
}

export async function handleFlowCallback(input: {
  botId: string;
  chatId: number;
  data: string;
  username?: string;
  journeyStartedAt?: Date | string | null;
}) {
  if (input.data === "flow:plans") {
    const loaded = await loadFlow(input.botId);
    if (!loaded) return false;
    const plansStep = loaded.flow.steps.find((s) => s.type === "plans");
    if (plansStep) {
      return runFlowStep({
        botId: input.botId,
        chatId: input.chatId,
        stepId: plansStep.id,
        username: input.username,
        journeyStartedAt: input.journeyStartedAt || new Date(),
      });
    }
    const { sendPlans } = await import("./funnel");
    await sendPlans(input.botId, input.chatId);
    return true;
  }

  if (input.data.startsWith("flow:next:")) {
    const stepId = input.data.slice("flow:next:".length);
    return runFlowStep({
      botId: input.botId,
      chatId: input.chatId,
      stepId,
      username: input.username,
      journeyStartedAt: input.journeyStartedAt || new Date(),
    });
  }

  return false;
}

import { prisma } from "./prisma";
import {
  BotFlow,
  botFlowSchema,
  firstMessageStep,
  getStep,
  migrateFlowToV2,
  nextScheduleDate,
  scheduleSteps,
  validateFlowTimings,
} from "./bot-flow";

const FLOW_MAILING_PREFIX = "flow-schedule:";

function normalizeFlow(flowInput: unknown): { ok: true; flow: BotFlow } | { ok: false; error: string; details?: unknown } {
  const migrated = migrateFlowToV2(flowInput);
  if (!migrated) {
    const parsed = botFlowSchema.safeParse(flowInput);
    return {
      ok: false,
      error: "Fluxo inválido",
      details: parsed.success ? undefined : parsed.error.flatten(),
    };
  }
  // Posição 1 da fila = sempre /START
  const flow: typeof migrated = {
    ...migrated,
    entryStepId: migrated.steps[0]?.id || migrated.entryStepId,
  };
  const entry = getStep(flow, flow.entryStepId);
  if (!entry) {
    return { ok: false, error: "Fluxo sem passos" };
  }
  const timingError = validateFlowTimings(flow);
  if (timingError) return { ok: false, error: timingError };
  return { ok: true, flow };
}

export async function publishBotFlow(botId: string, flowInput: unknown) {
  const normalized = normalizeFlow(flowInput);
  if (!normalized.ok) return normalized;

  const flow = normalized.flow;
  const startStep = getStep(flow, flow.entryStepId);
  const firstMsg =
    startStep?.type === "message" ? startStep : firstMessageStep(flow);
  const firstCta = firstMsg?.type === "message" ? firstMsg.buttons?.[0] : undefined;

  const bot = await prisma.bot.update({
    where: { id: botId },
    data: {
      mode: "flow",
      flowGraph: JSON.stringify(flow),
      ...(firstMsg?.type === "message" && firstMsg.text
        ? { startMessage: firstMsg.text }
        : {}),
      ...(firstCta?.label ? { ctaText: firstCta.label, ctaEnabled: true } : {}),
    },
  });

  await syncScheduleMailings(botId, flow);

  return { ok: true as const, bot, flow };
}

export async function saveBotFlowDraft(botId: string, flowInput: unknown) {
  const normalized = normalizeFlow(flowInput);
  if (!normalized.ok) return normalized;
  const flow = normalized.flow;
  await prisma.bot.update({
    where: { id: botId },
    data: { flowGraph: JSON.stringify(flow) },
  });
  return { ok: true as const, flow };
}

async function syncScheduleMailings(botId: string, flow: BotFlow) {
  const schedules = scheduleSteps(flow);
  const keepNames = new Set(schedules.map((s) => `${FLOW_MAILING_PREFIX}${s.id}`));

  const existing = await prisma.mailing.findMany({
    where: { botId, name: { startsWith: FLOW_MAILING_PREFIX } },
  });

  for (const m of existing) {
    if (!keepNames.has(m.name)) {
      await prisma.mailing.update({
        where: { id: m.id },
        data: { status: "paused" },
      });
    }
  }

  for (const step of schedules) {
    const name = `${FLOW_MAILING_PREFIX}${step.id}`;
    const scheduleAt = nextScheduleDate(step);
    const audience =
      step.audience === "customers" ? "customers" : step.audience === "leads" ? "all" : "all";

    const found = existing.find((m) => m.name === name);
    const data = {
      botId,
      name,
      message: step.message,
      audience,
      status: "active" as const,
      sendType: "recurring" as const,
      everyHours: 24,
      scheduleAt,
      planIdsJson: JSON.stringify(step.planIds || []),
      bumpEnabled: false,
    };

    if (found) {
      await prisma.mailing.update({ where: { id: found.id }, data });
    } else {
      await prisma.mailing.create({ data });
    }
  }
}

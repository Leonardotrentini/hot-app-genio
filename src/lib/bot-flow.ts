import { z } from "zod";

export const MAX_JOURNEY_DAYS = 30;
const MAX_JOURNEY_MS = MAX_JOURNEY_DAYS * 24 * 60 * 60 * 1000;

const optionalUrl = z
  .union([z.string().url(), z.literal(""), z.null()])
  .optional()
  .nullable();

export const stepTimingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("manual") }),
  z.object({
    mode: z.literal("delay"),
    amount: z.number().positive().max(MAX_JOURNEY_DAYS * 24 * 7),
    unit: z.enum(["minutes", "hours", "days", "weeks"]),
    /** Quando unit=days: horário de São Paulo no dia alvo (relativo ao /START) */
    atHour: z.number().int().min(0).max(23).optional().nullable(),
    atMinute: z.number().int().min(0).max(59).optional().nullable(),
  }),
  z.object({
    mode: z.literal("journey"),
    day: z.number().int().min(0).max(MAX_JOURNEY_DAYS),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
  }),
]);

export type StepTiming = z.infer<typeof stepTimingSchema>;

export const flowButtonSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(64),
  action: z.enum(["next", "buy_plan", "show_plans", "url"]),
  planId: z.string().optional().nullable(),
  url: optionalUrl,
  nextStepId: z.string().optional().nullable(),
});

const messageStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("message"),
  text: z.string().default(""),
  mediaUrl: optionalUrl,
  mediaType: z.enum(["none", "photo", "video", "document", "audio"]).default("none"),
  /** Áudio separado (MP3/OGG) — opcional junto com texto */
  audioUrl: optionalUrl,
  buttons: z.array(flowButtonSchema).default([]),
  timing: stepTimingSchema.default({ mode: "manual" }),
  /** @deprecated migrado para timing */
  delaySeconds: z.number().int().min(0).max(MAX_JOURNEY_MS / 1000).optional().nullable(),
});

const waitStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("wait"),
  seconds: z.number().int().min(1).max(MAX_JOURNEY_MS / 1000),
});

const plansStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("plans"),
  title: z.string().optional().nullable(),
  planIds: z.array(z.string()).default([]),
  timing: stepTimingSchema.default({ mode: "manual" }),
});

const scheduleStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("schedule"),
  cronHour: z.number().int().min(0).max(23),
  cronMinute: z.number().int().min(0).max(59),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  message: z.string().min(1),
  planIds: z.array(z.string()).default([]),
  audience: z.enum(["all", "leads", "customers"]).default("all"),
});

export const flowStepSchema = z.discriminatedUnion("type", [
  messageStepSchema,
  waitStepSchema,
  plansStepSchema,
  scheduleStepSchema,
]);

export const botFlowSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  entryStepId: z.string().min(1),
  steps: z.array(flowStepSchema).min(1),
});

export type FlowButton = z.infer<typeof flowButtonSchema>;
export type FlowStep = z.infer<typeof flowStepSchema>;
export type BotFlow = z.infer<typeof botFlowSchema> & { version: 2; steps: FlowStep[] };

export function newId(prefix = "s") {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function delayToSeconds(
  amount: number,
  unit: "minutes" | "hours" | "days" | "weeks",
): number {
  if (unit === "minutes") return Math.round(amount * 60);
  if (unit === "hours") return Math.round(amount * 3600);
  if (unit === "days") return Math.round(amount * 86400);
  return Math.round(amount * 7 * 86400);
}

export function secondsToDelayTiming(seconds: number): Extract<StepTiming, { mode: "delay" }> {
  const s = Math.max(1, Math.round(seconds));
  if (s % 604800 === 0) return { mode: "delay", amount: s / 604800, unit: "weeks" };
  if (s % 86400 === 0) return { mode: "delay", amount: s / 86400, unit: "days" };
  if (s % 3600 === 0) return { mode: "delay", amount: s / 3600, unit: "hours" };
  if (s >= 60 && s % 60 === 0) return { mode: "delay", amount: s / 60, unit: "minutes" };
  if (s >= 86400) return { mode: "delay", amount: Math.round((s / 86400) * 10) / 10, unit: "days" };
  if (s >= 3600) return { mode: "delay", amount: Math.round((s / 3600) * 10) / 10, unit: "hours" };
  return { mode: "delay", amount: Math.max(1, Math.round(s / 60)), unit: "minutes" };
}

/** Normaliza journey legado → delay em dias + horário BRT. */
export function normalizeTiming(timing: StepTiming | null | undefined): StepTiming {
  if (!timing) return { mode: "manual" };
  if (timing.mode === "journey") {
    return {
      mode: "delay",
      amount: Math.max(1, timing.day || 1),
      unit: "days",
      atHour: timing.hour,
      atMinute: timing.minute,
    };
  }
  return timing;
}

export function getStepTiming(step: FlowStep): StepTiming {
  if (step.type === "message" || step.type === "plans") {
    return normalizeTiming(step.timing || { mode: "manual" });
  }
  if (step.type === "wait") {
    return secondsToDelayTiming(step.seconds);
  }
  return { mode: "manual" };
}

export function formatTimingLabel(timing: StepTiming | null | undefined): string {
  const t = normalizeTiming(timing);
  if (!t || t.mode === "manual") return "manual";
  if (t.mode === "delay") {
    const u =
      t.unit === "minutes"
        ? "min"
        : t.unit === "hours"
          ? "h"
          : t.unit === "days"
            ? "dias"
            : "sem";
    if ((t.unit === "days" || t.unit === "weeks") && t.atHour != null) {
      const hh = String(t.atHour).padStart(2, "0");
      const mm = String(t.atMinute ?? 0).padStart(2, "0");
      return `+${t.amount} ${u} · ${hh}:${mm} BRT`;
    }
    return `+${t.amount} ${u} (desde /START)`;
  }
  return "manual";
}

/** Converte fluxo v1 (delaySeconds + wait) para v2 com timing. */
export function migrateFlowToV2(raw: unknown): BotFlow | null {
  const parsed = botFlowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const flow = parsed.data;

  // 1) anexar delaySeconds da mensagem ao próximo passo se existir
  let steps = flow.steps.map((s) => ({ ...s })) as FlowStep[];

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === "message" && s.delaySeconds && s.delaySeconds > 0) {
      const next = steps.slice(i + 1).find((x) => x.type === "message" || x.type === "plans" || x.type === "wait");
      if (next && (next.type === "message" || next.type === "plans")) {
        if (!next.timing || next.timing.mode === "manual") {
          (next as any).timing = secondsToDelayTiming(s.delaySeconds);
        }
      } else if (!next) {
        // keep as timing on same? ignore — delay after last message unused
      }
      (s as any).delaySeconds = 0;
      if (!(s as any).timing) (s as any).timing = { mode: "manual" };
    }
  }

  // 2) fold wait steps into following message/plans timing
  const folded: FlowStep[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === "wait") {
      const nextIdx = steps.findIndex((x, j) => j > i && (x.type === "message" || x.type === "plans"));
      if (nextIdx >= 0) {
        const next = steps[nextIdx] as Extract<FlowStep, { type: "message" | "plans" }>;
        if (!next.timing || next.timing.mode === "manual") {
          (steps[nextIdx] as any).timing = secondsToDelayTiming(s.seconds);
        }
      }
      continue;
    }
    if (s.type === "message" || s.type === "plans") {
      folded.push({
        ...s,
        timing: s.timing || { mode: "manual" },
        ...(s.type === "message" ? { delaySeconds: 0 } : {}),
      } as FlowStep);
    } else {
      folded.push(s);
    }
  }

  const entry =
    folded.find((s) => s.id === flow.entryStepId)?.id ||
    folded.find((s) => s.type === "message")?.id ||
    folded[0]?.id;
  if (!entry) return null;

  return { version: 2, entryStepId: entry, steps: folded };
}

export function parseBotFlow(raw: string | null | undefined): BotFlow | null {
  if (!raw) return null;
  try {
    const json = JSON.parse(raw);
    return migrateFlowToV2(json);
  } catch {
    return null;
  }
}

export function getStep(flow: BotFlow, stepId: string) {
  return flow.steps.find((s) => s.id === stepId) || null;
}

/** Próximo passo sequencial na timeline (ignorando schedule). */
export function getNextSequentialStepId(flow: BotFlow, currentStepId: string): string | null {
  const runnable = flow.steps.filter((s) => s.type !== "schedule" && s.type !== "wait");
  const idx = runnable.findIndex((s) => s.id === currentStepId);
  if (idx < 0 || idx >= runnable.length - 1) return null;
  return runnable[idx + 1].id;
}

export function seedFlowFromBot(input: {
  startMessage?: string | null;
  ctaText?: string | null;
  ctaEnabled?: boolean | null;
  planIds?: string[];
}): BotFlow {
  const msgId = newId("msg");
  const plansId = newId("plans");
  const buttons: FlowButton[] = [];
  if (input.ctaEnabled !== false) {
    buttons.push({
      id: newId("btn"),
      label: input.ctaText || "Ver planos",
      action: "show_plans",
      planId: null,
      url: null,
      nextStepId: plansId,
    });
  }

  const steps: FlowStep[] = [
    {
      id: msgId,
      type: "message",
      text: input.startMessage || "Olá! Bem-vindo.",
      mediaUrl: null,
      mediaType: "none",
      audioUrl: null,
      buttons,
      timing: { mode: "manual" },
      delaySeconds: 0,
    },
    {
      id: plansId,
      type: "plans",
      title: "Escolha um plano:",
      planIds: input.planIds || [],
      timing: { mode: "manual" },
    },
  ];

  return { version: 2, entryStepId: msgId, steps };
}

export function firstMessageStep(flow: BotFlow) {
  return flow.steps.find((s) => s.type === "message") || null;
}

export function scheduleSteps(flow: BotFlow) {
  return flow.steps.filter((s) => s.type === "schedule");
}

export function validateFlowTimings(flow: BotFlow): string | null {
  const entry = getStep(flow, flow.entryStepId);
  if (!entry || (entry.type !== "message" && entry.type !== "plans")) {
    return "O /START precisa ser uma mensagem ou bloco de produtos";
  }
  for (const step of flow.steps) {
    if (step.type !== "message" && step.type !== "plans") continue;
    const t = step.timing || { mode: "manual" as const };
    if (t.mode === "delay") {
      const secs = delayToSeconds(t.amount, t.unit);
      if (secs > MAX_JOURNEY_MS / 1000) return `Timing de "${step.id}" passa de 30 dias`;
    }
    if (t.mode === "journey" && t.day > MAX_JOURNEY_DAYS) {
      return `Dia da jornada inválido (máx ${MAX_JOURNEY_DAYS})`;
    }
  }
  return null;
}

function brtWallClockToUtc(base: Date, addDays: number, hour: number, minute: number): Date {
  const startBr = new Date(base.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const targetBr = new Date(startBr);
  targetBr.setDate(startBr.getDate() + addDays);
  const y = targetBr.getFullYear();
  const m = String(targetBr.getMonth() + 1).padStart(2, "0");
  const d = String(targetBr.getDate()).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return new Date(`${y}-${m}-${d}T${hh}:${mm}:00-03:00`);
}

/** Calcula runAt UTC a partir do timing — sempre relativo ao /START (journeyStartedAt). */
export function computeRunAt(input: {
  timing: StepTiming;
  now?: Date;
  journeyStartedAt: Date;
}): Date | null {
  const now = input.now || new Date();
  const t = normalizeTiming(input.timing);
  if (t.mode === "manual") return null;

  if (t.mode !== "delay") return null;

  let runAt: Date;

  // Dias/semanas com horário de São Paulo no dia alvo
  if ((t.unit === "days" || t.unit === "weeks") && t.atHour != null) {
    const days = t.unit === "weeks" ? Math.round(t.amount * 7) : Math.round(t.amount);
    runAt = brtWallClockToUtc(
      input.journeyStartedAt,
      days,
      t.atHour,
      t.atMinute ?? 0,
    );
  } else {
    // minutos / horas / dias sem horário → offset desde o /START
    const secs = delayToSeconds(t.amount, t.unit);
    runAt = new Date(input.journeyStartedAt.getTime() + secs * 1000);
  }

  if (runAt.getTime() <= now.getTime()) {
    runAt = now;
  }
  if (runAt.getTime() - input.journeyStartedAt.getTime() > MAX_JOURNEY_MS) {
    return new Date(input.journeyStartedAt.getTime() + MAX_JOURNEY_MS);
  }
  return runAt;
}

/** Próximo horário BR (America/Sao_Paulo) para um step de agenda em massa. */
export function nextScheduleDate(step: Extract<FlowStep, { type: "schedule" }>, from = new Date()) {
  const days = step.daysOfWeek?.length ? step.daysOfWeek : [0, 1, 2, 3, 4, 5, 6];
  for (let add = 0; add < 8; add++) {
    const d = new Date(from.getTime() + add * 24 * 60 * 60 * 1000);
    const br = new Date(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
    const dow = br.getDay();
    if (!days.includes(dow)) continue;
    const candidate = new Date(br);
    candidate.setHours(step.cronHour, step.cronMinute, 0, 0);
    const asBrString = candidate
      .toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" })
      .replace(" ", "T");
    const utcGuess = new Date(`${asBrString}-03:00`);
    if (utcGuess.getTime() > from.getTime() + 30_000) return utcGuess;
  }
  return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}

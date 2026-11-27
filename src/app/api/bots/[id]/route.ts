import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deleteBotWebhook, getWebhookInfo, setBotWebhook } from "@/lib/telegram";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  startMessage: z.string().optional(),
  isActive: z.boolean().optional(),
  registerWebhook: z.boolean().optional(),
  ctaEnabled: z.boolean().optional(),
  ctaText: z.string().optional(),
  notifyChatId: z.string().nullable().optional(),
  externalWebhookUrl: z.string().nullable().optional(),
  ignoreRepeatedStart: z.boolean().optional(),
  mode: z.enum(["guided", "flow"]).optional(),
});

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({
    where: { id },
    include: { channels: true, _count: { select: { memberships: true } } },
  });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  let webhook = null;
  try {
    webhook = await getWebhookInfo(bot.tokenEnc);
  } catch {
    webhook = null;
  }

  return NextResponse.json({
    id: bot.id,
    name: bot.name,
    username: bot.username,
    isActive: bot.isActive,
    startMessage: bot.startMessage,
    channels: bot.channels,
    memberships: bot._count.memberships,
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

  const { registerWebhook: _rw, ...data } = parsed.data;
  const updated = await prisma.bot.update({
    where: { id },
    data,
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

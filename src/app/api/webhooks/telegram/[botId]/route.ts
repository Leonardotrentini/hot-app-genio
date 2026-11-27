import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleBotUpdate } from "@/lib/funnel";

type Ctx = { params: Promise<{ botId: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { botId } = await ctx.params;
  const secret = req.headers.get("x-telegram-bot-api-secret-token");
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot || !bot.isActive) return NextResponse.json({ ok: true });
  if (secret && secret !== bot.webhookSecret) {
    return NextResponse.json({ error: "secret" }, { status: 401 });
  }

  const update = await req.json();
  try {
    await handleBotUpdate(botId, update);
  } catch (e) {
    console.error("webhook telegram", e);
  }
  return NextResponse.json({ ok: true });
}

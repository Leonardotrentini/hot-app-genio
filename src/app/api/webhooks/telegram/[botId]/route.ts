import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleBotUpdate } from "@/lib/funnel";

/** Folga para o after() que manda as etapas com atraso em segundos e apaga mídias. */
export const maxDuration = 150;

type Ctx = { params: Promise<{ botId: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { botId } = await ctx.params;
  const secret = req.headers.get("x-telegram-bot-api-secret-token") || "";
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot || !bot.isActive) {
    return NextResponse.json({ error: "bot" }, { status: 404 });
  }
  if (!secret || secret !== bot.webhookSecret) {
    return NextResponse.json({ error: "secret" }, { status: 401 });
  }

  const update = await req.json().catch(() => null);
  if (!update || typeof update !== "object") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  try {
    await handleBotUpdate(botId, update);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("webhook telegram", e);
    return NextResponse.json({ error: "processing" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { createTelegramClient } from "@/lib/telegram";
import { logMessage } from "@/lib/conversations";
import { createAndSendPix } from "@/lib/funnel";

export async function GET(req: Request) {
  const filter = new URL(req.url).searchParams.get("filter");
  const botId = new URL(req.url).searchParams.get("botId") || undefined;

  let telegramIdsWithPix: string[] | undefined;
  if (filter === "pix_pending" || filter === "pix_expired" || filter === "paid") {
    const status = filter === "pix_pending" ? "pending" : filter === "pix_expired" ? "expired" : "paid";
    const orders = await prisma.order.findMany({ where: { status, botId, ...viaBot(modeloDaReq(req)) }, select: { telegramUserId: true } });
    telegramIdsWithPix = [...new Set(orders.map((o) => o.telegramUserId))];
  }

  const conversations = await prisma.conversation.findMany({
    where: {
      botId,
      ...viaBot(modeloDaReq(req)),
      telegramUserId: telegramIdsWithPix ? { in: telegramIdsWithPix } : undefined,
    },
    include: { bot: { select: { name: true } }, lead: true },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
  });
  return NextResponse.json(conversations);
}

export async function POST(req: Request) {
  const body = await req.json();
  if (body.action === "send") {
    const conv = await prisma.conversation.findUnique({
      where: { id: body.conversationId },
      include: { bot: true },
    });
    if (!conv) return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 });
    const tg = createTelegramClient(conv.bot.tokenEnc);
    await tg.api.sendMessage(Number(conv.telegramUserId), body.text);
    await logMessage({
      botId: conv.botId,
      telegramUserId: conv.telegramUserId,
      telegramUsername: conv.telegramUsername,
      direction: "out",
      text: body.text,
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "generate_pix") {
    await createAndSendPix({
      botId: body.botId,
      planId: body.planId,
      chatId: Number(body.telegramUserId),
      username: body.username,
      type: "principal",
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}

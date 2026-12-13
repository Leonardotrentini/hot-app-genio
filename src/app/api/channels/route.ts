import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { getChat } from "@/lib/telegram";
import { vaultChatIdSet } from "@/lib/vault";

const schema = z.object({
  botId: z.string().min(1),
  chatId: z.string().optional(),
  title: z.string().optional(),
  inviteLink: z.string().url().optional().or(z.literal("")),
});

export async function GET(req: Request) {
  const botId = new URL(req.url).searchParams.get("botId");
  const channels = await prisma.channel.findMany({
    where: { ...(botId ? { botId } : {}), ...viaBot(modeloDaReq(req)) },
    include: {
      bot: { select: { id: true, name: true, username: true } },
      _count: { select: { memberships: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  // isVault: o canal é cofre de algum bot (não pode ser canal de entrega)
  const vaults = await vaultChatIdSet();
  return NextResponse.json(channels.map((c) => ({ ...c, isVault: vaults.has(c.chatId) })));
}

function normalizeInvite(link?: string) {
  const raw = (link || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (!u.hostname.includes("t.me")) return raw;
    return `https://t.me${u.pathname}`;
  } catch {
    return raw;
  }
}

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const bot = await prisma.bot.findUnique({ where: { id: parsed.data.botId } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  const inviteLink = normalizeInvite(parsed.data.inviteLink);
  let chatId = (parsed.data.chatId || "").trim();

  if (!chatId && inviteLink) {
    // placeholder até /vincular ou Chat ID real (-100...)
    const slug = inviteLink.replace(/^https?:\/\/t\.me\//, "").replace(/\W+/g, "_");
    chatId = `pending:${slug}`;
  }

  if (!chatId) {
    return NextResponse.json(
      { error: "Informe o Chat ID (-100...) ou o link de convite do canal" },
      { status: 400 },
    );
  }

  let title = parsed.data.title || inviteLink || chatId;
  let type = "channel";
  if (!chatId.startsWith("pending:")) {
    try {
      const chat = await getChat(bot.tokenEnc, chatId);
      title = ("title" in chat && chat.title) || title;
      type = chat.type;
    } catch {
      // permite cadastrar mesmo se getChat falhar (bot ainda não admin)
    }
  }

  const channel = await prisma.channel.upsert({
    where: {
      botId_chatId: { botId: bot.id, chatId },
    },
    update: { title, type, isActive: true, inviteLink },
    create: {
      botId: bot.id,
      chatId,
      title,
      type,
      inviteLink,
    },
  });

  await prisma.auditLog.create({
    data: {
      botId: bot.id,
      action: "channel.linked",
      meta: JSON.stringify({ channelId: channel.id, chatId: channel.chatId, inviteLink }),
    },
  });

  return NextResponse.json(channel);
}

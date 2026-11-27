import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createTelegramClient } from "@/lib/telegram";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  message: z.string().min(1).max(4000),
  parseMode: z.enum(["HTML", "Markdown", "MarkdownV2"]).optional(),
});

/** Publica mensagem no canal pelo bot (post programado / teste). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Mensagem inválida" }, { status: 400 });
  }

  const channel = await prisma.channel.findUnique({
    where: { id },
    include: { bot: true },
  });
  if (!channel) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  if (channel.chatId.startsWith("pending:")) {
    return NextResponse.json(
      { error: "Canal ainda sem Chat ID. Envie /vincular no canal primeiro." },
      { status: 400 },
    );
  }
  if (!channel.bot?.isActive) {
    return NextResponse.json({ error: "Bot inativo" }, { status: 400 });
  }

  const tg = createTelegramClient(channel.bot.tokenEnc);
  try {
    const sent = await tg.api.sendMessage(channel.chatId, parsed.data.message, {
      parse_mode: parsed.data.parseMode || "HTML",
      link_preview_options: { is_disabled: true },
    });

    await prisma.auditLog.create({
      data: {
        botId: channel.botId,
        action: "channel.post",
        meta: JSON.stringify({
          channelId: channel.id,
          chatId: channel.chatId,
          messageId: sent.message_id,
          preview: parsed.data.message.slice(0, 120),
        }),
      },
    });

    return NextResponse.json({
      ok: true,
      messageId: sent.message_id,
      chatId: channel.chatId,
      title: channel.title,
    });
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        error: "Falha ao postar no canal",
        detail: err,
        tip: "Confirme que o bot é admin com permissão de postar mensagens.",
      },
      { status: 502 },
    );
  }
}

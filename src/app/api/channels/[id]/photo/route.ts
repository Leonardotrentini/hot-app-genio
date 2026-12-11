import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setChannelPhoto } from "@/lib/telegram";
import { readJpegFromForm, telegramPhotoError } from "@/lib/photo-upload";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Troca a foto do canal no Telegram (multipart: file = JPG). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const channel = await prisma.channel.findUnique({ where: { id }, include: { bot: true } });
  if (!channel) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  if (channel.chatId.startsWith("pending:")) {
    return NextResponse.json(
      { error: "Canal ainda sem Chat ID. Envie /vincular no canal primeiro." },
      { status: 400 },
    );
  }

  const read = await readJpegFromForm(req);
  if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });

  try {
    await setChannelPhoto(channel.bot.tokenEnc, channel.chatId, read.jpeg);
  } catch (e) {
    return NextResponse.json({ error: telegramPhotoError(e) }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

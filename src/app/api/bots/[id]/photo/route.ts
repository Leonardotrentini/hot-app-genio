import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setBotProfilePhoto } from "@/lib/telegram";
import { readJpegFromForm, telegramPhotoError } from "@/lib/photo-upload";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Troca a foto de perfil do bot no Telegram (multipart: file = JPG). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  const read = await readJpegFromForm(req);
  if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });

  try {
    await setBotProfilePhoto(bot.tokenEnc, read.jpeg);
  } catch (e) {
    return NextResponse.json({ error: telegramPhotoError(e) }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

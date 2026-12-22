import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getChannelPhoto, setChannelPhoto } from "@/lib/telegram";
import { readJpegFromForm, telegramPhotoError } from "@/lib/photo-upload";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Foto atual do canal, para a prévia do painel logado. Repassa os bytes: o token nunca vai ao navegador. Sem foto: 204. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const channel = await prisma.channel.findUnique({
    where: { id },
    select: { chatId: true, bot: { select: { tokenEnc: true } } },
  });
  if (!channel) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  const semFoto = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  if (channel.chatId.startsWith("pending:")) return semFoto();

  try {
    const foto = await getChannelPhoto(channel.bot.tokenEnc, channel.chatId);
    if (!foto) return semFoto();
    const headers = { ETag: `"${foto.id}"`, "Cache-Control": "private, no-cache" };
    if (req.headers.get("if-none-match")?.includes(headers.ETag)) return new Response(null, { status: 304, headers });
    return new Response(await foto.baixar(), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch (e) {
    console.error("[channels/photo]", id, e instanceof Error ? e.message : "erro");
    return NextResponse.json({ error: "Falha ao buscar a foto no Telegram" }, { status: 502 });
  }
}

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

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBotProfilePhoto, setBotProfilePhoto } from "@/lib/telegram";
import { readJpegFromForm, telegramPhotoError } from "@/lib/photo-upload";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Foto de perfil atual do bot (só para o painel logado). Repassa os bytes: o token nunca vai ao navegador.
 * Sem foto devolve 204 e a tela mostra a inicial do nome.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id }, select: { tokenEnc: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  try {
    const foto = await getBotProfilePhoto(bot.tokenEnc);
    if (!foto) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    // sempre confere se a foto mudou; se não mudou, não baixa de novo
    const headers = { ETag: `"${foto.id}"`, "Cache-Control": "private, no-cache" };
    if (req.headers.get("if-none-match")?.includes(headers.ETag)) return new Response(null, { status: 304, headers });
    return new Response(await foto.baixar(), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch (e) {
    console.error("[bots/photo]", id, e instanceof Error ? e.message : "erro");
    return NextResponse.json({ error: "Falha ao buscar a foto no Telegram" }, { status: 502 });
  }
}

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

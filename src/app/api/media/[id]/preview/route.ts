import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import { linkDaPrevia } from "@/lib/media/previas";
import { createTelegramClient } from "@/lib/telegram";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Prévia de uma mídia da biblioteca (só para o painel logado).
 * Baixa o arquivo do Telegram pelo bot que importou e repassa os bytes — o token nunca vai ao navegador.
 * O Bot API só entrega arquivos até 20 MB; acima disso usa a cópia pequena guardada no envio (se houver) ou devolve 413.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const media = await prisma.media.findUnique({
    where: { id },
    select: { telegramFileId: true, mimeType: true, tipo: true, bot: { select: { tokenEnc: true } } },
  });
  if (!media) return NextResponse.json({ error: "Mídia não encontrada" }, { status: 404 });
  if (!media.telegramFileId) return NextResponse.json({ error: "Mídia ainda não está pronta" }, { status: 409 });

  let filePath: string | undefined;
  try {
    const file = await createTelegramClient(media.bot.tokenEnc).api.getFile(media.telegramFileId);
    filePath = file.file_path;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    console.error("[media/preview] getFile", id, msg);
    const tooBig = /too big/i.test(msg);
    if (tooBig && media.tipo === "video") {
      const link = await linkDaPrevia(id);
      if (link) return NextResponse.redirect(link, { status: 302, headers: { "Cache-Control": "private, max-age=1800" } });
    }
    // token não decifra: a ENCRYPTION_KEY deste servidor não é a mesma que cifrou o token do bot
    const badKey = /unable to authenticate data|Unsupported state/i.test(msg);
    return NextResponse.json(
      {
        error: tooBig
          ? "Arquivo acima de 20 MB: o Telegram não deixa baixar a prévia"
          : badKey
            ? "Não deu para abrir o token do bot: a ENCRYPTION_KEY deste servidor é diferente da de produção"
            : "Falha ao buscar no Telegram",
      },
      { status: tooBig ? 413 : badKey ? 500 : 502 },
    );
  }
  if (!filePath) return NextResponse.json({ error: "Telegram não devolveu o arquivo" }, { status: 502 });

  const res = await fetch(`https://api.telegram.org/file/bot${decrypt(media.bot.tokenEnc)}/${filePath}`, {
    // avançar o vídeo na prévia pede só um trecho do arquivo
    headers: req.headers.get("range") ? { Range: req.headers.get("range")! } : {},
  });
  if (!res.ok || !res.body) return NextResponse.json({ error: "Falha ao baixar do Telegram" }, { status: 502 });

  const fallbackType = media.tipo === "photo" ? "image/jpeg" : media.tipo === "video" ? "video/mp4" : "application/octet-stream";
  const faixa = res.status === 206 ? res.headers.get("content-range") : null;
  // .mov com H.264 toca no navegador se for anunciado como mp4
  const mime = media.mimeType === "video/quicktime" ? "video/mp4" : media.mimeType;
  return new Response(res.body, {
    status: faixa ? 206 : 200,
    headers: {
      ...(faixa ? { "Content-Range": faixa, "Accept-Ranges": "bytes" } : {}),
      "Content-Type": mime || res.headers.get("content-type") || fallbackType,
      ...(res.headers.get("content-length") ? { "Content-Length": res.headers.get("content-length")! } : {}),
      "Cache-Control": "private, max-age=3600",
    },
  });
}

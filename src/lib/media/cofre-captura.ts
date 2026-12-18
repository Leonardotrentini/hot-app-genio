/**
 * Mídia postada à mão no canal-cofre (pelo app do Telegram) entra sozinha na Biblioteca do bot.
 * Vantagem: o app do Telegram grava largura/altura certas, então o vídeo nunca sai "esticado",
 * e não passa pelo limite de download do Drive.
 * Pasta: a 1ª hashtag da legenda (#vip, #videos-corrigidos, #previas/canal); sem hashtag, "cofre".
 */
import { prisma } from "@/lib/prisma";
import type { MediaTipo } from "./library";

export const PASTA_COFRE_PADRAO = "cofre";

type Arquivo = { file_id: string; file_unique_id?: string; file_size?: number; file_name?: string; mime_type?: string };
type Post = {
  message_id: number;
  chat?: { id: number | string };
  caption?: string;
  photo?: (Arquivo & { width?: number; height?: number })[];
  video?: Arquivo & { duration?: number; width?: number; height?: number };
  document?: Arquivo;
};

/** 1ª hashtag da legenda vira a pasta (aceita letras, números, _, - e /). */
export function pastaDaLegenda(caption?: string) {
  const m = (caption || "").match(/#([\p{L}\p{N}_\-/]+)/u);
  const pasta = m?.[1]?.replace(/^\/+|\/+$/g, "").toLowerCase();
  return pasta || PASTA_COFRE_PADRAO;
}

/** O que a mensagem carrega e que a Biblioteca sabe reenviar por file_id. */
export function midiaDoPost(post: Post): { tipo: MediaTipo; arquivo: Arquivo; duracaoSeg?: number; ext: string } | null {
  if (post.video) return { tipo: "video", arquivo: post.video, duracaoSeg: post.video.duration, ext: ".mp4" };
  if (post.photo?.length) return { tipo: "photo", arquivo: post.photo[post.photo.length - 1], ext: ".jpg" };
  const doc = post.document;
  if (doc && /^(image|video)\//.test(doc.mime_type || "")) return { tipo: "document", arquivo: doc, ext: "" };
  return null;
}

/**
 * Trata um channel_post do canal-cofre do bot. Retorna a mídia criada, ou null quando não é do cofre,
 * não tem mídia ou já está na Biblioteca (ex.: o upload que o próprio app fez no cofre).
 */
export async function capturarPostDoCofre(bot: { id: string; vaultChatId: string | null }, post: Post) {
  if (!bot.vaultChatId || String(post.chat?.id) !== bot.vaultChatId) return null;
  const m = midiaDoPost(post);
  if (!m) return null;

  const sourceRef = `${bot.vaultChatId}:${post.message_id}`;
  const jaExiste = await prisma.media.findFirst({
    where: {
      botId: bot.id,
      OR: [{ telegramFileId: m.arquivo.file_id }, { source: "cofre", sourceRef }],
    },
    select: { id: true },
  });
  if (jaExiste) return null;

  const pasta = pastaDaLegenda(post.caption);
  const ult = await prisma.media.findFirst({
    where: { botId: bot.id, pasta },
    orderBy: { ordem: "desc" },
    select: { ordem: true },
  });
  const nome = m.arquivo.file_name || `cofre-${post.message_id}${m.ext}`;

  return prisma.media.create({
    data: {
      botId: bot.id,
      pasta,
      nomeArquivo: nome,
      tipo: m.tipo,
      mimeType: m.arquivo.mime_type || null,
      tamanhoBytes: BigInt(m.arquivo.file_size || 0),
      ordem: (ult?.ordem ?? 0) + 1,
      source: "cofre",
      sourceRef,
      telegramFileId: m.arquivo.file_id,
      status: "ready",
      ...(m.duracaoSeg ? { duracaoSeg: m.duracaoSeg } : {}),
    },
  });
}

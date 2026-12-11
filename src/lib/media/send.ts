/** Envio de mídias da biblioteca (por file_id) para um chat. */
import type { Api, InlineKeyboard } from "grammy";
import type { InputMediaDocument, InputMediaPhoto, InputMediaVideo } from "grammy/types";
import type { MediaTipo } from "./library";

type Item = { tipo: MediaTipo; fileId: string };

const CAPTION_MAX = 1024;

/**
 * Envia 1 mídia (com legenda e botões) ou um álbum (legenda no 1º item).
 * Se a legenda passar de 1024 caracteres ou houver botões num álbum, o texto vai numa
 * mensagem separada logo depois. Retorna quantas mensagens foram enviadas.
 */
export async function sendLibraryMedia(
  api: Api,
  chatId: number | string,
  items: Item[],
  opts: { text?: string; replyMarkup?: InlineKeyboard; parseMode?: "HTML"; messageIds?: number[] } = {},
) {
  const keep = (m: unknown) => {
    for (const x of Array.isArray(m) ? m : [m]) {
      const id = (x as { message_id?: number } | null)?.message_id;
      if (opts.messageIds && typeof id === "number") opts.messageIds.push(id);
    }
  };
  const text = opts.text || "";
  const parse_mode = opts.parseMode ?? "HTML";
  const captionFits = text.length <= CAPTION_MAX;
  let sent = 0;

  if (items.length === 1) {
    const it = items[0];
    const extra = {
      ...(captionFits && text ? { caption: text, parse_mode } : {}),
      ...(captionFits && opts.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
    };
    if (it.tipo === "photo") keep(await api.sendPhoto(chatId, it.fileId, extra));
    else if (it.tipo === "video") keep(await api.sendVideo(chatId, it.fileId, { ...extra, supports_streaming: true }));
    else keep(await api.sendDocument(chatId, it.fileId, extra));
    sent += 1;
    if (!captionFits && (text || opts.replyMarkup)) {
      keep(await api.sendMessage(chatId, text || "👇", { parse_mode, reply_markup: opts.replyMarkup }));
      sent += 1;
    }
    return sent;
  }

  const group = items.map((it, i) => {
    const caption = i === 0 && captionFits && text ? { caption: text, parse_mode } : {};
    if (it.tipo === "photo") return { type: "photo", media: it.fileId, ...caption } as InputMediaPhoto;
    if (it.tipo === "video") return { type: "video", media: it.fileId, ...caption } as InputMediaVideo;
    return { type: "document", media: it.fileId, ...caption } as InputMediaDocument;
  });
  keep(await api.sendMediaGroup(chatId, group as InputMediaPhoto[]));
  sent += 1;
  if ((!captionFits && text) || opts.replyMarkup) {
    keep(await api.sendMessage(chatId, (!captionFits && text) || "👇", { parse_mode, reply_markup: opts.replyMarkup }));
    sent += 1;
  }
  return sent;
}

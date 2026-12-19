/** Envio de mídias da biblioteca (por file_id) para um chat. */
import type { Api, InlineKeyboard } from "grammy";
import type { InlineKeyboardMarkup, InputMediaDocument, InputMediaPhoto, InputMediaVideo } from "grammy/types";
import type { MediaTipo } from "./library";

type Item = { tipo: MediaTipo; fileId: string };

const CAPTION_MAX = 1024;

export type MediaOpts = {
  text?: string;
  replyMarkup?: InlineKeyboard | InlineKeyboardMarkup;
  /** texto da mensagem que leva os botões quando eles não vão na mídia (padrão "👇") */
  textoBotoes?: string;
  parseMode?: "HTML";
  /** recebe os ids de todas as mensagens enviadas */
  messageIds?: number[];
  /** recebe só os ids das mensagens da mídia (com a legenda dela), sem a mensagem de texto/botões */
  mediaMessageIds?: number[];
  /** efeito de faíscas (has_spoiler) em foto e vídeo; documento não aceita */
  spoiler?: boolean;
  /** animação ao chegar (message_effect_id), só em conversa privada; vai na mensagem da mídia */
  efeitoId?: string;
  /** protect_content só nas mensagens da mídia */
  proteger?: boolean;
  /** botões numa mensagem separada (para continuarem no chat se a mídia for apagada) */
  botoesSeparados?: boolean;
  /** x1: envia pela conta pessoal conectada ao bot (Telegram Business) */
  businessConnectionId?: string;
};

/**
 * Envia 1 mídia (com legenda e botões) ou um álbum (legenda no 1º item).
 * Se a legenda passar de 1024 caracteres, houver botões num álbum ou botoesSeparados, o texto/botões vão numa
 * mensagem separada logo depois. Retorna quantas mensagens foram enviadas.
 */
export async function sendLibraryMedia(api: Api, chatId: number | string, items: Item[], opts: MediaOpts = {}) {
  const keep = (m: unknown, media: boolean) => {
    for (const x of Array.isArray(m) ? m : [m]) {
      const id = (x as { message_id?: number } | null)?.message_id;
      if (typeof id !== "number") continue;
      opts.messageIds?.push(id);
      if (media) opts.mediaMessageIds?.push(id);
    }
  };
  const text = opts.text || "";
  const parse_mode = opts.parseMode ?? "HTML";
  const captionFits = text.length <= CAPTION_MAX;
  const spoiler = (tipo: MediaTipo) => (opts.spoiler && tipo !== "document" ? { has_spoiler: true } : {});
  const protect = opts.proteger ? { protect_content: true } : {};
  const efeito = opts.efeitoId ? { message_effect_id: opts.efeitoId } : {};
  const biz = opts.businessConnectionId ? { business_connection_id: opts.businessConnectionId } : {};
  const kbJunto = opts.replyMarkup && !opts.botoesSeparados ? opts.replyMarkup : undefined;
  let sent = 0;

  if (items.length === 1) {
    const it = items[0];
    const extra = {
      ...biz,
      ...(captionFits && text ? { caption: text, parse_mode } : {}),
      ...(captionFits && kbJunto ? { reply_markup: kbJunto } : {}),
      ...protect,
      ...efeito,
      ...spoiler(it.tipo),
    };
    if (it.tipo === "photo") keep(await api.sendPhoto(chatId, it.fileId, extra), true);
    else if (it.tipo === "video") keep(await api.sendVideo(chatId, it.fileId, { ...extra, supports_streaming: true }), true);
    else keep(await api.sendDocument(chatId, it.fileId, extra), true);
    sent += 1;
    const textoSobra = !captionFits ? text : "";
    const botoesSobra = opts.replyMarkup && (!captionFits || opts.botoesSeparados) ? opts.replyMarkup : undefined;
    if (textoSobra || botoesSobra) {
      keep(await api.sendMessage(chatId, textoSobra || opts.textoBotoes || "👇", { ...biz, parse_mode, reply_markup: botoesSobra }), false);
      sent += 1;
    }
    return sent;
  }

  const group = items.map((it, i) => {
    const caption = i === 0 && captionFits && text ? { caption: text, parse_mode } : {};
    const extra = { ...caption, ...spoiler(it.tipo) };
    if (it.tipo === "photo") return { type: "photo", media: it.fileId, ...extra } as InputMediaPhoto;
    if (it.tipo === "video") return { type: "video", media: it.fileId, ...extra } as InputMediaVideo;
    return { type: "document", media: it.fileId, ...caption } as InputMediaDocument;
  });
  keep(await api.sendMediaGroup(chatId, group as InputMediaPhoto[], { ...biz, ...protect, ...efeito }), true);
  sent += 1;
  if ((!captionFits && text) || opts.replyMarkup) {
    keep(await api.sendMessage(chatId, (!captionFits && text) || opts.textoBotoes || "👇", { ...biz, parse_mode, reply_markup: opts.replyMarkup }), false);
    sent += 1;
  }
  return sent;
}

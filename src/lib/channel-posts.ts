import { InputFile } from "grammy";
import type { InlineKeyboardMarkup } from "grammy/types";
import { botoesEfetivos, botoesParaGravar, type BotaoUrl, tecladoDoPost } from "./channel-buttons";
import { prisma } from "./prisma";
import { assertSafeExternalUrl } from "./security";
import { createTelegramClient } from "./telegram";
import { registrarEvento, tagPostLinks } from "./events";
import { ensureBotStartMention } from "./tg-html";

export { ensureBotStartMention };

// ───────────────────────── Mídia por link ─────────────────────────

/** Limite do Telegram para bot enviar arquivo (upload). Por link ele só baixa até 20 MB (foto: 5 MB). */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

type MediaInput = string | InputFile;
type SendOpts = { caption?: string; parse_mode: "HTML"; reply_markup?: InlineKeyboardMarkup };
/** Parte da API do Telegram usada para mandar uma mídia única. */
export type SingleMediaApi = {
  sendPhoto(chatId: string, m: MediaInput, o: SendOpts): Promise<{ message_id?: number }>;
  sendVideo(chatId: string, m: MediaInput, o: SendOpts): Promise<{ message_id?: number }>;
  sendDocument(chatId: string, m: MediaInput, o: SendOpts): Promise<{ message_id?: number }>;
};

/** Erros em que o Telegram não conseguiu baixar o link sozinho (arquivo grande demais, tipo errado, fora do ar). */
const URL_FALHOU = /failed to get HTTP URL content|wrong file identifier\/HTTP URL|wrong type of the web page content|file is too big|HTTP URL specified/i;

/** Baixa o arquivo do link (só https público, até 50 MB) para enviar como upload. */
export async function downloadForUpload(url: string, fetcher: typeof fetch = fetch) {
  const safe = assertSafeExternalUrl(url);
  const res = await fetcher(safe, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Não consegui baixar a mídia do link (HTTP ${res.status})`);
  const declarado = Number(res.headers.get("content-length") || 0);
  if (declarado > MAX_UPLOAD_BYTES) throw new Error("Mídia maior que 50 MB: envie pela Biblioteca, que comprime vídeos grandes");
  const partes: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("Mídia maior que 50 MB: envie pela Biblioteca, que comprime vídeos grandes");
    }
    partes.push(value);
  }
  const nome = decodeURIComponent(new URL(safe).pathname.split("/").pop() || "midia");
  return { data: Buffer.concat(partes), nome };
}

/**
 * Manda uma mídia única. Link https: primeiro deixa o Telegram baixar; se ele não conseguir
 * (acima de 20 MB, por exemplo), o servidor baixa e envia o arquivo. Outro texto = file_id do Telegram.
 */
export async function sendSingleMedia(
  api: SingleMediaApi,
  chatId: string,
  tipo: "photo" | "video" | "document",
  media: string,
  opts: SendOpts,
  fetcher: typeof fetch = fetch,
) {
  const send = (m: MediaInput) =>
    tipo === "photo" ? api.sendPhoto(chatId, m, opts) : tipo === "video" ? api.sendVideo(chatId, m, opts) : api.sendDocument(chatId, m, opts);
  try {
    return await send(media);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/^https:\/\//i.test(media) || !URL_FALHOU.test(msg)) throw e;
    const { data, nome } = await downloadForUpload(media, fetcher);
    return send(new InputFile(data, nome));
  }
}

export async function publishChannelPost(postId: string) {
  const claimed = await prisma.channelPost.updateMany({
    where: { id: postId, status: { in: ["scheduled", "draft"] } },
    data: { status: "processing" },
  });
  if (claimed.count === 0) {
    const existing = await prisma.channelPost.findUnique({ where: { id: postId } });
    if (existing?.status === "sent") return existing;
    throw new Error("Post já em processamento ou inválido");
  }

  const post = await prisma.channelPost.findUnique({
    where: { id: postId },
    include: { bot: true, channel: true },
  });
  if (!post) throw new Error("Post não encontrado");
  if (post.channel.botId !== post.botId) {
    await prisma.channelPost.update({
      where: { id: postId },
      data: { status: "failed", error: "Bot/canal incompatíveis" },
    });
    throw new Error("Bot/canal incompatíveis");
  }
  if (post.channel.chatId.startsWith("pending:")) {
    await prisma.channelPost.update({
      where: { id: postId },
      data: { status: "failed", error: "Canal sem Chat ID real" },
    });
    throw new Error("Canal sem Chat ID real");
  }

  const tg = createTelegramClient(post.bot.tokenEnc);
  const chatId = post.channel.chatId;
  // links do bot no post levam o código do próprio post (?start=p_<id>) → /starts por post
  const message = tagPostLinks(ensureBotStartMention(post.message || "", post.bot.username), post.id);
  const caption = message || undefined;
  // botões do post (ou os padrão do canal), um por linha
  const reply_markup = tecladoDoPost(botoesEfetivos(post, post.channel), post.id);

  const messageIds: number[] = [];
  try {
    const keep = (m: { message_id?: number } | undefined) => {
      if (typeof m?.message_id === "number") messageIds.push(m.message_id);
    };
    const libraryIds = JSON.parse(post.mediaIdsJson || "[]") as string[];
    if (libraryIds.length) {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(post.botId, libraryIds);
      await sendLibraryMedia(tg.api, chatId, items, {
        text: message,
        messageIds,
        replyMarkup: reply_markup,
        textoBotoes: post.channel.textoBotoesAlbum || "👇",
      });
    } else if ((post.mediaType === "photo" || post.mediaType === "video" || post.mediaType === "document") && post.mediaUrl) {
      keep(await sendSingleMedia(tg.api as unknown as SingleMediaApi, chatId, post.mediaType, post.mediaUrl, { caption, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) }));
    } else {
      if (!message) throw new Error("Mensagem vazia");
      keep(
        await tg.api.sendMessage(chatId, message, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: false },
          ...(reply_markup ? { reply_markup } : {}),
        }),
      );
    }

    const sent = await prisma.channelPost.update({
      where: { id: postId },
      data: { status: "sent", sentAt: new Date(), error: null, telegramMessageIdsJson: JSON.stringify(messageIds) },
    });
    await registrarEvento({
      tipo: "post_enviado",
      botId: post.botId,
      channelId: post.channelId,
      postId: post.id,
      meta: {
        midias: libraryIds,
        mediaType: libraryIds.length > 1 ? "album" : post.mediaType,
        mensagens: messageIds.length,
        caracteres: (post.message || "").length,
        temLink: /t\.me\//.test(message),
        botoes: reply_markup?.inline_keyboard.length ?? 0,
      },
    });
    return sent;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    // sem isto o motivo não aparece no log da Vercel (o MCP/painel só recebe "Falha ao publicar")
    console.error("[post] envio falhou", postId, `mensagens já enviadas: ${JSON.stringify(messageIds)}`, e);
    await prisma.channelPost
      .update({
        where: { id: postId },
        data: { status: "failed", error: error.slice(0, 500) },
      })
      .catch((e2) => console.error("[post] não gravou a falha", postId, e2));
    await registrarEvento({ tipo: "post_falhou", botId: post.botId, channelId: post.channelId, postId: post.id, meta: { erro: error.slice(0, 200) } });
    throw e;
  }
}

export async function processDueChannelPosts(limit = 20) {
  const due = await prisma.channelPost.findMany({
    where: {
      status: "scheduled",
      scheduledAt: { lte: new Date() },
    },
    orderBy: { scheduledAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let sent = 0;
  let failed = 0;
  for (const post of due) {
    try {
      await publishChannelPost(post.id);
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  return { due: due.length, sent, failed };
}

type DeleteResult = {
  id: string;
  /** removido do histórico do painel */
  removido: boolean;
  /** apagado também no canal do Telegram (só posts enviados) */
  apagadoNoCanal: boolean | null;
  aviso?: string;
};

/**
 * Apaga posts de canal. Agendados/falhos/cancelados: só somem do histórico (e não saem mais).
 * Enviados: apaga a(s) mensagem(ns) no canal (o Telegram pode recusar depois de 48 h) e só então remove do
 * histórico; se continuar no canal, o post fica na lista com o aviso. soHistorico: tira da lista sem mexer no
 * canal (ex.: já apagado à mão). Posts em processamento não são mexidos.
 */
export async function deleteChannelPosts(ids: string[], opts: { soHistorico?: boolean } = {}): Promise<DeleteResult[]> {
  const posts = await prisma.channelPost.findMany({
    where: { id: { in: ids } },
    include: { bot: { select: { tokenEnc: true } }, channel: { select: { chatId: true } } },
  });
  const out: DeleteResult[] = [];
  for (const id of ids) {
    const p = posts.find((x) => x.id === id);
    if (!p) {
      out.push({ id, removido: false, apagadoNoCanal: null, aviso: "Não encontrado" });
      continue;
    }
    if (p.status === "processing") {
      out.push({ id, removido: false, apagadoNoCanal: null, aviso: "Está sendo enviado agora; tente de novo em instantes" });
      continue;
    }
    let apagadoNoCanal: boolean | null = null;
    let aviso: string | undefined;
    if (p.status === "sent" && !opts.soHistorico) {
      let msgIds: number[] = [];
      try {
        msgIds = (JSON.parse(p.telegramMessageIdsJson || "[]") as unknown[]).filter((x): x is number => typeof x === "number");
      } catch {
        msgIds = [];
      }
      if (!msgIds.length) {
        apagadoNoCanal = false;
        aviso = "Enviado antes do histórico guardar o id da mensagem: apague à mão no canal";
      } else {
        try {
          const tg = createTelegramClient(p.bot.tokenEnc);
          // uma a uma: deleteMessages pula em silêncio o que não consegue apagar
          for (const msgId of msgIds) {
            await tg.api.deleteMessage(p.channel.chatId, msgId).catch((e) => {
              // já foi apagada à mão: era o que se queria
              if (!/message to delete not found|MESSAGE_ID_INVALID/i.test(e instanceof Error ? e.message : String(e))) throw e;
            });
          }
          apagadoNoCanal = true;
        } catch (e) {
          apagadoNoCanal = false;
          const msg = e instanceof Error ? e.message : String(e);
          aviso = /can't be deleted|MESSAGE_DELETE_FORBIDDEN/i.test(msg)
            ? "O Telegram não deixou apagar (mais de 48 h ou bot sem permissão de apagar): apague à mão no canal"
            : `Falha ao apagar no canal: ${msg.slice(0, 160)}`;
        }
      }
    }
    if (apagadoNoCanal === false) {
      out.push({ id, removido: false, apagadoNoCanal, aviso });
      continue;
    }
    await prisma.channelPost.delete({ where: { id } });
    out.push({ id, removido: true, apagadoNoCanal, ...(aviso ? { aviso } : {}) });
  }
  return out;
}

// ───────────────────────── Reprogramar post que já saiu ─────────────────────────

type FwdFile = { file_id: string };
type FwdMessage = {
  message_id: number;
  photo?: FwdFile[];
  video?: FwdFile;
  animation?: FwdFile;
  document?: FwdFile;
};
/** Parte da API do Telegram usada para recuperar a mídia de uma mensagem do canal. */
export type ForwardApi = {
  forwardMessage(chatId: string, fromChatId: string, messageId: number, other?: object): Promise<FwdMessage>;
  deleteMessage(chatId: string, messageId: number): Promise<unknown>;
};

function msgIdsOf(json: string | null | undefined) {
  try {
    return (JSON.parse(json || "[]") as unknown[]).filter((x): x is number => typeof x === "number");
  } catch {
    return [];
  }
}

/**
 * Pega o file_id da mídia de uma mensagem que já está no canal: encaminha para o canal-cofre do bot,
 * lê o file_id e apaga a cópia do cofre. O file_id só vale para esse bot.
 */
async function midiaDoCanal(api: ForwardApi, vaultChatId: string, channelChatId: string, messageId: number) {
  let fwd: FwdMessage;
  try {
    fwd = await api.forwardMessage(vaultChatId, channelChatId, messageId, { disable_notification: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/not found|MESSAGE_ID_INVALID/i.test(msg)) {
      throw new Error("A mensagem original não existe mais no canal (foi apagada): não dá para recuperar a mídia");
    }
    if (/protected|can't be forwarded/i.test(msg)) {
      throw new Error("O canal bloqueia encaminhar conteúdo: não dá para recuperar a mídia");
    }
    throw new Error(`Não consegui recuperar a mídia do canal: ${msg.slice(0, 160)}`);
  }
  await api.deleteMessage(vaultChatId, fwd.message_id).catch(() => undefined);
  if (fwd.photo?.length) return { mediaType: "photo", fileId: fwd.photo[fwd.photo.length - 1].file_id };
  if (fwd.video) return { mediaType: "video", fileId: fwd.video.file_id };
  if (fwd.animation) return { mediaType: "video", fileId: fwd.animation.file_id };
  if (fwd.document) return { mediaType: "document", fileId: fwd.document.file_id };
  return null;
}

/** Por download o Telegram só entrega ao bot arquivos de até 20 MB. */
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** Copia um arquivo do Telegram de um bot para outro e devolve o file_id que vale no bot de destino. */
export type TransferFn = (a: {
  fromTokenEnc: string;
  toTokenEnc: string;
  toVaultChatId: string;
  fileId: string;
  tipo: "photo" | "video" | "document";
}) => Promise<string>;

const GRANDE_DEMAIS =
  "O Telegram só deixa o bot baixar arquivos de até 20 MB, e esta mídia é maior: envie o arquivo na Biblioteca do bot do canal novo e agende um post com ela";

/** O bot de origem baixa o arquivo e o bot de destino o envia ao próprio cofre (a cópia fica guardada lá). */
export const transferirArquivo: TransferFn = async ({ fromTokenEnc, toTokenEnc, toVaultChatId, fileId, tipo }) => {
  const src = createTelegramClient(fromTokenEnc);
  let file: { file_path?: string; file_size?: number };
  try {
    file = await src.api.getFile(fileId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/file is too big/i.test(msg)) throw new Error(GRANDE_DEMAIS);
    throw new Error(`Não consegui pegar a mídia no bot de origem: ${msg.slice(0, 160)}`);
  }
  if ((file.file_size ?? 0) > MAX_DOWNLOAD_BYTES) throw new Error(GRANDE_DEMAIS);
  if (!file.file_path) throw new Error("O Telegram não devolveu o arquivo da mídia");
  const res = await fetch(`https://api.telegram.org/file/bot${src.token}/${file.file_path}`);
  if (!res.ok) throw new Error(`Não consegui baixar a mídia do Telegram (HTTP ${res.status})`);
  const data = new Uint8Array(await res.arrayBuffer());
  const nome = file.file_path.split("/").pop() || "midia";
  const { uploadToVault } = await import("./media/library");
  const up = await uploadToVault(createTelegramClient(toTokenEnc), toVaultChatId, tipo, data, nome);
  return up.fileId;
};

/**
 * Cria um post agendado novo com o conteúdo de um post que já saiu (ou falhou/foi cancelado).
 * O post original fica como está, no canal e no histórico (o Telegram não deixa mudar a data de uma mensagem).
 * Mídia: a mesma da Biblioteca, se ainda existir; senão é recuperada da própria mensagem no canal.
 */
export async function reschedulePost(
  input: { postId: string; quando: Date; texto?: string; channelId?: string; botoes?: BotaoUrl[] | null },
  opts: { api?: ForwardApi; transfer?: TransferFn } = {},
) {
  if (Number.isNaN(input.quando.getTime())) throw new Error("Data/hora inválida");
  if (input.quando.getTime() < Date.now() - 60_000) throw new Error("Esse horário já passou: escolha um horário futuro");

  const post = await prisma.channelPost.findUnique({
    where: { id: input.postId },
    include: {
      bot: { select: { tokenEnc: true, vaultChatId: true } },
      channel: { select: { chatId: true, title: true } },
    },
  });
  if (!post) throw new Error("Post não encontrado");
  if (!["sent", "failed", "cancelled"].includes(post.status)) {
    throw new Error("Esse post ainda não saiu: use editar_post_canal para mudar a data");
  }

  let destino: { id: string; botId: string; title: string; bot?: { tokenEnc: string; vaultChatId: string | null } } = {
    id: post.channelId,
    botId: post.botId,
    title: post.channel.title,
  };
  if (input.channelId && input.channelId !== post.channelId) {
    const canal = await prisma.channel.findUnique({
      where: { id: input.channelId },
      select: { id: true, botId: true, chatId: true, title: true, bot: { select: { tokenEnc: true, vaultChatId: true } } },
    });
    if (!canal) throw new Error("Canal não encontrado");
    if (canal.chatId.startsWith("pending:")) throw new Error("Esse canal ainda não foi vinculado: envie /vincular nele primeiro");
    destino = { id: canal.id, botId: canal.botId, title: canal.title, bot: canal.bot };
  }
  const outroBot = destino.botId !== post.botId;

  const libraryIds = JSON.parse(post.mediaIdsJson || "[]") as string[];
  const temMidia = libraryIds.length > 0 || post.mediaType !== "none";
  let midia: { mediaIdsJson: string; mediaType: string; mediaUrl: string | null; origem: string } = {
    mediaIdsJson: "[]",
    mediaType: "none",
    mediaUrl: null,
    origem: "sem mídia",
  };

  if (temMidia) {
    const naBiblioteca = libraryIds.length
      ? await prisma.media.findMany({ where: { botId: post.botId, id: { in: libraryIds }, status: "ready" }, select: { id: true } })
      : [];
    const msgIds = msgIdsOf(post.telegramMessageIdsJson);
    const porLink = Boolean(post.mediaUrl && /^https?:\/\//i.test(post.mediaUrl) && post.mediaType !== "album");
    if (libraryIds.length && naBiblioteca.length === libraryIds.length) {
      midia = { mediaIdsJson: post.mediaIdsJson, mediaType: post.mediaType, mediaUrl: null, origem: "Biblioteca" };
    } else if (porLink) {
      // o link vale para qualquer bot; se o Telegram não baixar, o envio baixa e manda o arquivo
      midia = { mediaIdsJson: "[]", mediaType: post.mediaType, mediaUrl: post.mediaUrl, origem: "link original" };
    } else if (post.status === "sent" && msgIds.length === 1 && post.bot.vaultChatId) {
      const api = opts.api ?? (createTelegramClient(post.bot.tokenEnc).api as unknown as ForwardApi);
      const rec = await midiaDoCanal(api, post.bot.vaultChatId, post.channel.chatId, msgIds[0]);
      if (rec) {
        midia = { mediaIdsJson: "[]", mediaType: rec.mediaType, mediaUrl: rec.fileId, origem: "recuperada do canal" };
      } else if (!post.message.trim()) {
        throw new Error("Não achei mídia na mensagem original do canal");
      }
    } else if (post.mediaType === "album" || msgIds.length > 1) {
      throw new Error("Álbum com mídia apagada da Biblioteca: não dá para reprogramar. Envie as mídias de novo e agende um post novo");
    } else if (post.status === "sent" && msgIds.length === 1 && !post.bot.vaultChatId) {
      throw new Error("A mídia foi apagada da Biblioteca e o bot não tem canal-cofre para recuperá-la do canal");
    } else {
      throw new Error("A mídia deste post foi apagada da Biblioteca e não há mensagem no canal para recuperá-la");
    }
    // file_id do Telegram (Biblioteca ou recuperado) só vale no bot de origem: passa o arquivo para o bot do canal novo
    if (outroBot && midia.origem !== "link original" && midia.mediaType !== "none") {
      if (midia.mediaType === "album") {
        throw new Error("Álbum não pode ir para canal de outro bot: envie as mídias na Biblioteca do bot do canal novo");
      }
      if (!destino.bot?.vaultChatId) {
        throw new Error("O bot do canal novo não tem canal-cofre: defina o cofre dele para receber a mídia");
      }
      let fileId = midia.mediaUrl;
      if (midia.origem === "Biblioteca") {
        const [item] = await prisma.media.findMany({ where: { id: libraryIds[0] }, select: { telegramFileId: true } });
        fileId = item?.telegramFileId ?? null;
      }
      if (!fileId) throw new Error("Não achei o arquivo da mídia no Telegram");
      const tipo = midia.mediaType as "photo" | "video" | "document";
      const novoFileId = await (opts.transfer ?? transferirArquivo)({
        fromTokenEnc: post.bot.tokenEnc,
        toTokenEnc: destino.bot.tokenEnc,
        toVaultChatId: destino.bot.vaultChatId,
        fileId,
        tipo,
      });
      midia = { mediaIdsJson: "[]", mediaType: tipo, mediaUrl: novoFileId, origem: `${midia.origem}, copiada para o outro bot` };
    }
  }

  const message = input.texto ?? post.message;
  if (!message.trim() && midia.mediaType === "none") throw new Error("Post sem mídia precisa de texto");

  const novo = await prisma.channelPost.create({
    data: {
      botId: destino.botId,
      channelId: destino.id,
      message,
      mediaUrl: midia.mediaUrl,
      mediaType: midia.mediaType,
      mediaIdsJson: midia.mediaIdsJson,
      // mesmos botões do original (null continua usando o padrão do canal de destino)
      botoesJson: input.botoes !== undefined ? botoesParaGravar(input.botoes) : post.botoesJson,
      status: "scheduled",
      scheduledAt: input.quando,
    },
  });
  return {
    ok: true,
    original: { id: post.id, status: post.status, enviadoEm: post.sentAt },
    novo: { id: novo.id, canal: destino.title, status: novo.status, agendadoPara: novo.scheduledAt, midia: midia.origem },
  };
}

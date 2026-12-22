/**
 * Edita um post que já está no canal: a legenda, a mídia ou as duas. O post fica no mesmo lugar, com os mesmos botões.
 * Ao trocar a mídia, a antiga é guardada antes no cofre do bot e entra na Biblioteca, na pasta "trocadas".
 */
import type { InlineKeyboardMarkup, InputMedia } from "grammy/types";
import { botoesEfetivos, tecladoDoPost } from "./channel-buttons";
import { tagPostLinks } from "./events";
import { capturarPostDoCofre } from "./media/cofre-captura";
import { resolveLibraryMedia } from "./media/library";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { tamanhoVisivel } from "./previa-post";
import { ensureBotStartMention } from "./tg-html";

export const PASTA_TROCADAS = "trocadas";

type Encaminhada = Parameters<typeof capturarPostDoCofre>[1];
type ComTeclado = { reply_markup?: InlineKeyboardMarkup };
/** Parte da API do Telegram usada na edição. */
export type EdicaoApi = {
  forwardMessage(chatId: string, fromChatId: string, messageId: number, other?: object): Promise<Encaminhada>;
  deleteMessage(chatId: string, messageId: number): Promise<unknown>;
  editMessageMedia(chatId: string, messageId: number, media: InputMedia, other?: ComTeclado): Promise<unknown>;
  editMessageCaption(chatId: string, messageId: number, other: ComTeclado & { caption?: string; parse_mode: "HTML" }): Promise<unknown>;
  editMessageText(chatId: string, messageId: number, text: string, other: ComTeclado & { parse_mode: "HTML" }): Promise<unknown>;
};

const lista = (json: string | null | undefined): unknown[] => {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

type PostSalvo = { status: string; mediaType: string; mediaIdsJson: string; telegramMessageIdsJson: string };

/** Por que este post não aceita edição no canal (null = aceita). */
export function motivoNaoEdita(p: Pick<PostSalvo, "status" | "telegramMessageIdsJson">): string | null {
  if (p.status !== "sent") return "Só dá para mudar no canal um post que já foi enviado";
  if (!lista(p.telegramMessageIdsJson).length) return "Enviado antes de o painel guardar o id da mensagem: mude à mão no Telegram";
  return null;
}

/** Por que este post não aceita trocar a mídia (null = aceita). */
export function motivoNaoTroca(p: PostSalvo): string | null {
  const motivo = motivoNaoEdita(p);
  if (motivo) return motivo;
  if (p.mediaType === "album" || lista(p.mediaIdsJson).length > 1) return "Ainda não dá para trocar a mídia de um álbum";
  if (p.mediaType === "none") return "Este post não tem mídia";
  return null;
}

function erroDoTelegram(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  if (/not found|MESSAGE_ID_INVALID/i.test(msg)) return "Esse post não existe mais no canal (foi apagado)";
  if (/protected|can't be forwarded/i.test(msg)) return "O canal bloqueia encaminhar conteúdo, então não dá para guardar a mídia antiga";
  if (/can't be edited/i.test(msg)) return "O Telegram não deixa editar esse post";
  if (/caption is too long/i.test(msg)) return "O texto do post é longo demais para ir junto com a mídia";
  if (/can't parse entities/i.test(msg)) return "O texto tem uma formatação quebrada (confira o link: <a href=...>texto</a>)";
  return `O Telegram recusou: ${msg.slice(0, 160)}`;
}

/** Post enviado antes de o painel guardar o id da mensagem: dá para recuperar pelo link do post. */
export function precisaDoLink(p: PostSalvo) {
  return p.status === "sent" && !lista(p.telegramMessageIdsJson).length && p.mediaType !== "album" && lista(p.mediaIdsJson).length <= 1;
}

/** Link de post de canal: t.me/c/<número>/<id> (privado) ou t.me/<usuario>/<id> (público). */
export function lerLinkDoPost(link: string): { canal: { interno: string } | { username: string }; msgId: number } | null {
  const m = link.trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:c\/(\d+)|([A-Za-z]\w{3,31}))\/(\d{1,10})\/?(?:\?\S*)?$/i);
  if (!m) return null;
  return { canal: m[1] ? { interno: m[1] } : { username: m[2].toLowerCase() }, msgId: Number(m[3]) };
}

type Original = Encaminhada & { forward_origin?: { type: string; date: number } };
export type LinkApi = Pick<EdicaoApi, "deleteMessage"> & {
  getChat(chatId: string): Promise<{ username?: string }>;
  forwardMessage(chatId: string, fromChatId: string, messageId: number, other?: object): Promise<Original>;
};
/** Folga entre a hora do Telegram e a gravada no painel (o envio de um vídeo pode demorar). */
const FOLGA_MS = 5 * 60_000;

/**
 * Guarda o id da mensagem de um post antigo a partir do link. Antes confere se é mesmo este post: canal, mídia e
 * hora de envio, lidos de uma cópia encaminhada ao cofre e apagada em seguida.
 */
export async function vincularPostPeloLink(input: { postId: string; link: string }, api?: LinkApi) {
  const post = await prisma.channelPost.findUnique({ where: { id: input.postId }, include: { bot: true, channel: true } });
  if (!post) throw new Error("Post não encontrado");
  if (!precisaDoLink(post)) throw new Error("Este post não precisa de link ou é um álbum");
  const lido = lerLinkDoPost(input.link);
  if (!lido) throw new Error("Link inválido. Ele é parecido com https://t.me/c/1234567890/12");

  const tg = api ?? (createTelegramClient(post.bot.tokenEnc).api as unknown as LinkApi);
  const chatId = post.channel.chatId;
  const outroCanal = `Esse link é de outro canal. Copie o link do post em “${post.channel.title}”`;
  if ("interno" in lido.canal) {
    if (`-100${lido.canal.interno}` !== chatId) throw new Error(outroCanal);
  } else {
    const chat = await tg.getChat(chatId).catch((e) => {
      throw new Error(erroDoTelegram(e));
    });
    if (chat.username?.toLowerCase() !== lido.canal.username) throw new Error(outroCanal);
  }

  const outros = await prisma.channelPost.findMany({
    where: { channelId: post.channelId, status: "sent", telegramMessageIdsJson: { not: "[]" } },
    select: { telegramMessageIdsJson: true },
  });
  if (outros.some((o) => lista(o.telegramMessageIdsJson).includes(lido.msgId))) throw new Error("Esse link é de outro post do histórico");

  const vault = post.bot.vaultChatId;
  if (!vault) throw new Error("O bot não tem canal-cofre, e ele é preciso para conferir o post");
  let copia: Original;
  try {
    copia = await tg.forwardMessage(vault, chatId, lido.msgId, { disable_notification: true });
  } catch (e) {
    throw new Error(erroDoTelegram(e));
  }
  await tg.deleteMessage(vault, copia.message_id).catch(() => undefined);

  const temMidia = Boolean(copia.photo?.length || copia.video || copia.document);
  const enviadoNoCanal = (copia.forward_origin?.date ?? 0) * 1000;
  if (temMidia !== (post.mediaType !== "none") || !post.sentAt || Math.abs(enviadoNoCanal - post.sentAt.getTime()) > FOLGA_MS) {
    throw new Error("Esse link é de outro post: a mídia ou a hora de envio não bate. Copie o link do post certo");
  }

  await prisma.channelPost.update({ where: { id: post.id }, data: { telegramMessageIdsJson: JSON.stringify([lido.msgId]) } });
  return { ok: true, postId: post.id, podeTrocarMidia: temMidia };
}

const LEGENDA_MAX = 1024;
const TEXTO_MAX = 4096;

/**
 * Em que mensagem está o texto do post. Legenda acima de 1024 sai numa mensagem separada, depois da mídia
 * (sendLibraryMedia); no álbum, a mensagem separada também pode ter só os botões.
 */
function ondeEstaOTexto(p: PostSalvo, msgIds: number[], textoAtual: string) {
  if (p.mediaType === "none") return { msgId: msgIds[0], legenda: false, comBotoes: true };
  const itens = Math.max(1, lista(p.mediaIdsJson).length);
  const separada = msgIds.length > itens && (itens === 1 || textoAtual.length > LEGENDA_MAX);
  return separada
    ? { msgId: msgIds[itens], legenda: false, comBotoes: true }
    : { msgId: msgIds[0], legenda: true, comBotoes: itens === 1 };
}

export async function editarPostEnviado(input: { postId: string; midiaId?: string; texto?: string }, api?: EdicaoApi) {
  const post = await prisma.channelPost.findUnique({ where: { id: input.postId }, include: { bot: true, channel: true } });
  if (!post) throw new Error("Post não encontrado");
  const motivo = input.midiaId ? motivoNaoTroca(post) : motivoNaoEdita(post);
  if (motivo) throw new Error(motivo);

  const mensagem = input.texto ?? post.message;
  const mudaTexto = mensagem !== post.message;
  if (!mudaTexto && !input.midiaId) throw new Error("Nada para mudar");

  const idsAntigos = lista(post.mediaIdsJson) as string[];
  if (input.midiaId && idsAntigos[0] === input.midiaId) throw new Error("O post já usa essa mídia: escolha outra");
  // confere bot e se está pronta: o file_id só vale no bot que enviou o post
  const nova = input.midiaId ? (await resolveLibraryMedia(post.botId, [input.midiaId]))[0] : null;

  const tg = api ?? (createTelegramClient(post.bot.tokenEnc).api as unknown as EdicaoApi);
  const chatId = post.channel.chatId;
  const msgIds = lista(post.telegramMessageIdsJson) as number[];
  const vault = post.bot.vaultChatId;

  // links do bot levam o código do post, como no envio
  const pronto = (t: string) => tagPostLinks(ensureBotStartMention(t, post.bot.username), post.id);
  const texto = pronto(mensagem);
  const lugar = ondeEstaOTexto(post, msgIds, pronto(post.message));
  if (mudaTexto) {
    if (!lugar.legenda && !texto.trim()) throw new Error("O texto não pode ficar vazio neste post");
    const max = lugar.legenda ? LEGENDA_MAX : TEXTO_MAX;
    if (tamanhoVisivel(texto) > max) throw new Error(`O texto pode ter até ${max} caracteres neste post`);
    // álbum: é pelo tamanho que se sabe onde o texto está, então ele não pode cruzar o limite
    if (idsAntigos.length > 1 && lugar.legenda !== texto.length <= LEGENDA_MAX) {
      throw new Error(`Neste álbum o texto precisa continuar com ${lugar.legenda ? "até" : "mais de"} ${LEGENDA_MAX} caracteres, contando o link`);
    }
  }
  const teclado = tecladoDoPost(botoesEfetivos(post, post.channel), post.id);
  const botoes = lugar.comBotoes && teclado ? { reply_markup: teclado } : {};

  // 1. guarda a mídia antiga, a não ser que ela já esteja na Biblioteca
  const naBiblioteca =
    nova && idsAntigos.length
      ? (await prisma.media.count({ where: { id: idsAntigos[0], botId: post.botId, status: "ready" } })) > 0
      : false;
  let copia: Encaminhada | null = null;
  if (nova && !naBiblioteca) {
    if (!vault) throw new Error("O bot não tem canal-cofre para guardar a mídia antiga: nada foi trocado");
    try {
      copia = await tg.forwardMessage(vault, chatId, msgIds[0], { disable_notification: true });
    } catch (e) {
      throw new Error(`${erroDoTelegram(e)}. Nada foi trocado.`);
    }
  }
  const desfazCopia = async () => {
    if (copia && vault) await tg.deleteMessage(vault, copia.message_id).catch(() => undefined);
  };

  // 2. legenda. Se ela vai na mesma mensagem da mídia nova, as duas mudam juntas no passo 3
  if (mudaTexto && !(nova && lugar.legenda)) {
    try {
      if (lugar.legenda) await tg.editMessageCaption(chatId, lugar.msgId, { caption: texto, parse_mode: "HTML", ...botoes });
      else await tg.editMessageText(chatId, lugar.msgId, texto, { parse_mode: "HTML", ...botoes });
    } catch (e) {
      // o canal já está com esse texto (ex.: mudado à mão): só falta gravar no painel
      if (!/message is not modified/i.test(e instanceof Error ? e.message : String(e))) {
        await desfazCopia();
        throw new Error(`${erroDoTelegram(e)}. Nada foi trocado.`);
      }
    }
    await prisma.channelPost.update({ where: { id: post.id }, data: { message: mensagem } });
  }

  // 3. mídia
  if (nova) {
    const media = {
      type: nova.tipo,
      media: nova.fileId,
      ...(lugar.legenda && texto ? { caption: texto, parse_mode: "HTML" } : {}),
      ...(nova.tipo === "video" ? { supports_streaming: true } : {}),
    } as InputMedia;
    try {
      await tg.editMessageMedia(chatId, msgIds[0], media, lugar.legenda ? botoes : {});
    } catch (e) {
      await desfazCopia();
      throw new Error(`${erroDoTelegram(e)}. ${mudaTexto && !lugar.legenda ? "Só o texto foi trocado." : "Nada foi trocado."}`);
    }
    await prisma.channelPost.update({
      where: { id: post.id },
      data: { message: mensagem, mediaIdsJson: JSON.stringify([nova.id]), mediaType: nova.tipo, mediaUrl: null },
    });
  }

  // 4. o canal já mudou: falha ao guardar a antiga vira aviso, não erro
  let aviso: string | undefined;
  let antiga = naBiblioteca ? "continua na Biblioteca" : `guardada na Biblioteca, pasta ${PASTA_TROCADAS}`;
  if (copia && vault) {
    try {
      const salva = await capturarPostDoCofre(
        { id: post.botId, vaultChatId: vault },
        { ...copia, chat: { ...copia.chat, id: Number(vault) }, caption: `#${PASTA_TROCADAS}` } as Encaminhada,
      );
      if (!salva) antiga = "guardada no canal-cofre";
    } catch (e) {
      console.error("[editar-enviado] não entrou na Biblioteca", post.id, e);
      antiga = "guardada no canal-cofre";
      aviso = "A mídia antiga está no canal-cofre, mas não entrou na Biblioteca";
    }
  }
  await prisma.auditLog
    .create({
      data: {
        botId: post.botId,
        action: "channel_post.edited_in_channel",
        meta: JSON.stringify({
          postId: post.id,
          ...(mudaTexto ? { textoAntigo: post.message } : {}),
          ...(nova ? { de: { ids: idsAntigos, tipo: post.mediaType, url: post.mediaUrl }, para: nova.id } : {}),
        }),
      },
    })
    .catch((e) => console.error("[editar-enviado] auditoria", post.id, e));

  return {
    ok: true,
    postId: post.id,
    canal: post.channel.title,
    legendaTrocada: mudaTexto,
    ...(nova ? { midia: { id: nova.id, tipo: nova.tipo, nome: nova.nome }, antiga } : {}),
    ...(aviso ? { aviso } : {}),
  };
}

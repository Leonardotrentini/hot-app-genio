/**
 * Troca a mídia de um post que já está no canal (editMessageMedia): o post fica no mesmo lugar, com o mesmo
 * texto, links e botões. A mídia antiga é guardada antes no cofre do bot e entra na Biblioteca, na pasta "trocadas".
 */
import type { InlineKeyboardMarkup, InputMedia } from "grammy/types";
import { botoesEfetivos, tecladoDoPost } from "./channel-buttons";
import { tagPostLinks } from "./events";
import { capturarPostDoCofre } from "./media/cofre-captura";
import { resolveLibraryMedia } from "./media/library";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { ensureBotStartMention } from "./tg-html";

export const PASTA_TROCADAS = "trocadas";

type Encaminhada = Parameters<typeof capturarPostDoCofre>[1];
/** Parte da API do Telegram usada na troca. */
export type TrocaApi = {
  forwardMessage(chatId: string, fromChatId: string, messageId: number, other?: object): Promise<Encaminhada>;
  deleteMessage(chatId: string, messageId: number): Promise<unknown>;
  editMessageMedia(chatId: string, messageId: number, media: InputMedia, other?: { reply_markup?: InlineKeyboardMarkup }): Promise<unknown>;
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

/** Por que este post não aceita trocar a mídia (null = aceita). */
export function motivoNaoTroca(p: PostSalvo): string | null {
  if (p.status !== "sent") return "Só dá para trocar a mídia de um post que já foi enviado";
  if (p.mediaType === "album" || lista(p.mediaIdsJson).length > 1) return "Ainda não dá para trocar a mídia de um álbum";
  if (p.mediaType === "none") return "Este post não tem mídia";
  if (!lista(p.telegramMessageIdsJson).length) return "Enviado antes de o painel guardar o id da mensagem: troque à mão no Telegram";
  return null;
}

function erroDoTelegram(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  if (/not found|MESSAGE_ID_INVALID/i.test(msg)) return "Esse post não existe mais no canal (foi apagado)";
  if (/protected|can't be forwarded/i.test(msg)) return "O canal bloqueia encaminhar conteúdo, então não dá para guardar a mídia antiga";
  if (/can't be edited/i.test(msg)) return "O Telegram não deixa editar esse post";
  if (/caption is too long/i.test(msg)) return "O texto do post é longo demais para ir junto com a mídia";
  return `O Telegram recusou: ${msg.slice(0, 160)}`;
}

export async function trocarMidiaDoPost(input: { postId: string; midiaId: string }, api?: TrocaApi) {
  const post = await prisma.channelPost.findUnique({ where: { id: input.postId }, include: { bot: true, channel: true } });
  if (!post) throw new Error("Post não encontrado");
  const motivo = motivoNaoTroca(post);
  if (motivo) throw new Error(motivo);

  const idsAntigos = lista(post.mediaIdsJson) as string[];
  if (idsAntigos[0] === input.midiaId) throw new Error("O post já usa essa mídia: escolha outra");
  // confere bot e se está pronta: o file_id só vale no bot que enviou o post
  const [nova] = await resolveLibraryMedia(post.botId, [input.midiaId]);

  const tg = api ?? (createTelegramClient(post.bot.tokenEnc).api as unknown as TrocaApi);
  const chatId = post.channel.chatId;
  const msgIds = lista(post.telegramMessageIdsJson) as number[];
  const vault = post.bot.vaultChatId;

  // 1. guarda a mídia antiga, a não ser que ela já esteja na Biblioteca
  const naBiblioteca = idsAntigos.length
    ? (await prisma.media.count({ where: { id: idsAntigos[0], botId: post.botId, status: "ready" } })) > 0
    : false;
  let copia: Encaminhada | null = null;
  if (!naBiblioteca) {
    if (!vault) throw new Error("O bot não tem canal-cofre para guardar a mídia antiga: nada foi trocado");
    try {
      copia = await tg.forwardMessage(vault, chatId, msgIds[0], { disable_notification: true });
    } catch (e) {
      throw new Error(`${erroDoTelegram(e)}. Nada foi trocado.`);
    }
  }

  // 2. troca. Texto acima do limite da legenda saiu numa segunda mensagem, com os botões: ela não muda
  const junto = msgIds.length === 1;
  const texto = tagPostLinks(ensureBotStartMention(post.message || "", post.bot.username), post.id);
  const teclado = junto ? tecladoDoPost(botoesEfetivos(post, post.channel), post.id) : undefined;
  const media = {
    type: nova.tipo,
    media: nova.fileId,
    ...(junto && texto ? { caption: texto, parse_mode: "HTML" } : {}),
    ...(nova.tipo === "video" ? { supports_streaming: true } : {}),
  } as InputMedia;
  try {
    await tg.editMessageMedia(chatId, msgIds[0], media, teclado ? { reply_markup: teclado } : {});
  } catch (e) {
    if (copia && vault) await tg.deleteMessage(vault, copia.message_id).catch(() => undefined);
    throw new Error(`${erroDoTelegram(e)}. Nada foi trocado.`);
  }

  // 3. registra. A partir daqui o canal já mudou: falha ao guardar vira aviso, não erro
  await prisma.channelPost.update({
    where: { id: post.id },
    data: { mediaIdsJson: JSON.stringify([nova.id]), mediaType: nova.tipo, mediaUrl: null },
  });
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
      console.error("[trocar-midia] não entrou na Biblioteca", post.id, e);
      antiga = "guardada no canal-cofre";
      aviso = "A mídia antiga está no canal-cofre, mas não entrou na Biblioteca";
    }
  }
  await prisma.auditLog
    .create({
      data: {
        botId: post.botId,
        action: "channel_post.media_changed",
        meta: JSON.stringify({ postId: post.id, de: { ids: idsAntigos, tipo: post.mediaType, url: post.mediaUrl }, para: nova.id }),
      },
    })
    .catch((e) => console.error("[trocar-midia] auditoria", post.id, e));

  return {
    ok: true,
    postId: post.id,
    canal: post.channel.title,
    midia: { id: nova.id, tipo: nova.tipo, nome: nova.nome },
    antiga,
    ...(aviso ? { aviso } : {}),
  };
}

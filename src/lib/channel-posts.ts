import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { registrarEvento, tagPostLinks } from "./events";

/** Transforma @bot em link clicável que abre o bot com /start */
export function ensureBotStartMention(message: string, botUsername: string | null | undefined) {
  const text = message || "";
  const u = (botUsername || "").replace(/^@/, "").trim();
  if (!text || !u) return text;
  if (text.includes(`t.me/${u}`)) return text;
  const link = `<a href="https://t.me/${u}?start=previa">@${u}</a>`;
  return text.replace(new RegExp(`@${u}\\b`, "gi"), link);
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

  try {
    const messageIds: number[] = [];
    const keep = (m: { message_id?: number } | undefined) => {
      if (typeof m?.message_id === "number") messageIds.push(m.message_id);
    };
    const libraryIds = JSON.parse(post.mediaIdsJson || "[]") as string[];
    if (libraryIds.length) {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(post.botId, libraryIds);
      await sendLibraryMedia(tg.api, chatId, items, { text: message, messageIds });
    } else if (post.mediaType === "photo" && post.mediaUrl) {
      keep(await tg.api.sendPhoto(chatId, post.mediaUrl, { caption, parse_mode: "HTML" }));
    } else if (post.mediaType === "video" && post.mediaUrl) {
      keep(await tg.api.sendVideo(chatId, post.mediaUrl, { caption, parse_mode: "HTML" }));
    } else if (post.mediaType === "document" && post.mediaUrl) {
      keep(await tg.api.sendDocument(chatId, post.mediaUrl, { caption, parse_mode: "HTML" }));
    } else {
      if (!message) throw new Error("Mensagem vazia");
      keep(
        await tg.api.sendMessage(chatId, message, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: false },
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
      },
    });
    return sent;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await prisma.channelPost.update({
      where: { id: postId },
      data: { status: "failed", error: error.slice(0, 500) },
    });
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
 * Enviados: tenta apagar a(s) mensagem(ns) no canal (o Telegram só deixa até 48 h depois do envio) e
 * remove do histórico. Posts em processamento não são mexidos.
 */
export async function deleteChannelPosts(ids: string[]): Promise<DeleteResult[]> {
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
    if (p.status === "sent") {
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
          await tg.api.deleteMessages(p.channel.chatId, msgIds);
          apagadoNoCanal = true;
        } catch (e) {
          apagadoNoCanal = false;
          const msg = e instanceof Error ? e.message : String(e);
          aviso = /can't be deleted|message to delete not found|MESSAGE_DELETE_FORBIDDEN/i.test(msg)
            ? "O Telegram não deixou apagar (mais de 48 h, já apagada ou bot sem permissão de apagar): apague à mão no canal"
            : `Falha ao apagar no canal: ${msg.slice(0, 160)}`;
        }
      }
    }
    await prisma.channelPost.delete({ where: { id } });
    out.push({ id, removido: true, apagadoNoCanal, ...(aviso ? { aviso } : {}) });
  }
  return out;
}

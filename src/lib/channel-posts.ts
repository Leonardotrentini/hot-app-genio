import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";

export async function publishChannelPost(postId: string) {
  const post = await prisma.channelPost.findUnique({
    where: { id: postId },
    include: { bot: true, channel: true },
  });
  if (!post) throw new Error("Post não encontrado");
  if (post.channel.chatId.startsWith("pending:")) {
    throw new Error("Canal sem Chat ID real");
  }

  const tg = createTelegramClient(post.bot.tokenEnc);
  const chatId = post.channel.chatId;
  const caption = post.message || undefined;

  try {
    if (post.mediaType === "photo" && post.mediaUrl) {
      await tg.api.sendPhoto(chatId, post.mediaUrl, {
        caption,
        parse_mode: "HTML",
      });
    } else if (post.mediaType === "video" && post.mediaUrl) {
      await tg.api.sendVideo(chatId, post.mediaUrl, {
        caption,
        parse_mode: "HTML",
      });
    } else if (post.mediaType === "document" && post.mediaUrl) {
      await tg.api.sendDocument(chatId, post.mediaUrl, {
        caption,
        parse_mode: "HTML",
      });
    } else {
      if (!post.message) throw new Error("Mensagem vazia");
      await tg.api.sendMessage(chatId, post.message, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: false },
      });
    }

    return prisma.channelPost.update({
      where: { id: postId },
      data: { status: "sent", sentAt: new Date(), error: null },
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await prisma.channelPost.update({
      where: { id: postId },
      data: { status: "failed", error: error.slice(0, 500) },
    });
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

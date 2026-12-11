import { prisma } from "./prisma";

export async function upsertLead(input: {
  botId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}) {
  return prisma.lead.upsert({
    where: {
      botId_telegramUserId: {
        botId: input.botId,
        telegramUserId: input.telegramUserId,
      },
    },
    update: {
      telegramUsername: input.telegramUsername || undefined,
      firstName: input.firstName || undefined,
      lastName: input.lastName || undefined,
      status: "active",
    },
    create: {
      botId: input.botId,
      telegramUserId: input.telegramUserId,
      telegramUsername: input.telegramUsername || null,
      firstName: input.firstName || null,
      lastName: input.lastName || null,
      status: "new",
    },
  });
}

export async function logMessage(input: {
  botId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  direction: "in" | "out" | "bot";
  text?: string;
  mediaType?: string;
}) {
  const lead = await upsertLead({
    botId: input.botId,
    telegramUserId: input.telegramUserId,
    telegramUsername: input.telegramUsername,
    firstName: input.firstName,
    lastName: input.lastName,
  });

  const conversation = await prisma.conversation.upsert({
    where: {
      botId_telegramUserId: {
        botId: input.botId,
        telegramUserId: input.telegramUserId,
      },
    },
    update: {
      leadId: lead.id,
      telegramUsername: input.telegramUsername || undefined,
      lastMessage: input.text?.slice(0, 500) || input.mediaType || "",
      lastMessageAt: new Date(),
      unreadCount: input.direction === "in" ? { increment: 1 } : undefined,
    },
    create: {
      botId: input.botId,
      leadId: lead.id,
      telegramUserId: input.telegramUserId,
      telegramUsername: input.telegramUsername || null,
      lastMessage: input.text?.slice(0, 500) || input.mediaType || "",
      unreadCount: input.direction === "in" ? 1 : 0,
    },
  });

  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      direction: input.direction,
      text: input.text || null,
      mediaType: input.mediaType || null,
    },
  });

  return conversation;
}

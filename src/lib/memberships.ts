import { addDays } from "date-fns";
import { prisma } from "./prisma";
import { kickMember } from "./telegram";

export async function grantMembership(input: {
  botId: string;
  channelId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
  planId?: string | null;
  durationDays: number;
}) {
  const expiresAt = addDays(new Date(), input.durationDays);
  const existing = await prisma.membership.findUnique({
    where: {
      botId_channelId_telegramUserId: {
        botId: input.botId,
        channelId: input.channelId,
        telegramUserId: input.telegramUserId,
      },
    },
  });

  if (existing) {
    const keepExpires =
      existing.status === "active" && existing.expiresAt > expiresAt
        ? existing.expiresAt
        : expiresAt;
    return prisma.membership.update({
      where: { id: existing.id },
      data: {
        planId: input.planId || existing.planId,
        telegramUsername: input.telegramUsername || existing.telegramUsername,
        status: "active",
        expiresAt: keepExpires,
        revokedAt: null,
        startsAt: existing.status === "active" ? existing.startsAt : new Date(),
      },
    });
  }

  return prisma.membership.create({
    data: {
      botId: input.botId,
      channelId: input.channelId,
      planId: input.planId || null,
      telegramUserId: input.telegramUserId,
      telegramUsername: input.telegramUsername || null,
      status: "active",
      expiresAt,
    },
  });
}

export async function revokeMembership(id: string, kick = true) {
  const membership = await prisma.membership.findUnique({
    where: { id },
    include: { bot: true, channel: true },
  });
  if (!membership) throw new Error("Membership não encontrada");

  if (kick && membership.bot.isActive && !membership.channel.chatId.startsWith("pending:")) {
    try {
      await kickMember(
        membership.bot.tokenEnc,
        membership.channel.chatId,
        Number(membership.telegramUserId),
      );
    } catch {
      // canal pode não permitir kick; ainda revogamos no banco
    }
  }

  return prisma.membership.update({
    where: { id },
    data: { status: "revoked", revokedAt: new Date() },
  });
}

export async function expireDueMemberships() {
  const due = await prisma.membership.findMany({
    where: {
      OR: [
        { status: "active", expiresAt: { lte: new Date() } },
        { status: "expire_pending" },
      ],
    },
    include: { bot: true, channel: true },
    take: 100,
  });

  let kicked = 0;
  let pendingKick = 0;
  for (const m of due) {
    let kickOk = true;
    if (m.bot.isActive && !m.channel.chatId.startsWith("pending:")) {
      try {
        await kickMember(m.bot.tokenEnc, m.channel.chatId, Number(m.telegramUserId));
        kicked += 1;
      } catch {
        kickOk = false;
        pendingKick += 1;
      }
    }

    await prisma.membership.update({
      where: { id: m.id },
      data: kickOk
        ? { status: "expired", revokedAt: new Date() }
        : { status: "expire_pending" },
    });

    await prisma.auditLog.create({
      data: {
        botId: m.botId,
        action: kickOk ? "membership.expired" : "membership.expire_pending",
        meta: JSON.stringify({ membershipId: m.id, telegramUserId: m.telegramUserId }),
      },
    });
  }

  return { processed: due.length, kicked, pendingKick };
}

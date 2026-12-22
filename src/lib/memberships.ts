import { addDays } from "date-fns";
import { enviarEntrega, escaparHtml, mensagemComLinks } from "./mensagem-entrega";
import { prisma } from "./prisma";
import { createChannelInvite, createTelegramClient, kickMember } from "./telegram";

export async function grantMembership(input: {
  botId: string;
  channelId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
  planId?: string | null;
  durationDays: number;
  /** acesso novo vindo de um bônus: sem etapas "vencendo"/"vencido" (o plano já tem as dele) */
  bonus?: boolean;
}) {
  const channel = await prisma.channel.findUnique({ where: { id: input.channelId } });
  if (!channel || channel.botId !== input.botId) {
    throw new Error("Canal inválido para este bot");
  }

  const existing = await prisma.membership.findUnique({
    where: {
      botId_channelId_telegramUserId: {
        botId: input.botId,
        channelId: input.channelId,
        telegramUserId: input.telegramUserId,
      },
    },
  });

  const now = new Date();
  let expiresAt = addDays(now, input.durationDays);
  if (existing?.status === "active" && existing.expiresAt > now) {
    // renovação: soma duração ao tempo remanescente
    expiresAt = addDays(existing.expiresAt, input.durationDays);
  }

  if (existing) {
    const eraAtivo = existing.status === "active";
    const renovado = await prisma.membership.update({
      where: { id: existing.id },
      data: {
        planId: input.planId || existing.planId,
        telegramUsername: input.telegramUsername || existing.telegramUsername,
        status: "active",
        expiresAt,
        revokedAt: null,
        startsAt: existing.status === "active" ? existing.startsAt : now,
      },
    });
    // bônus em cima de um acesso ativo: o vencimento mudou, então os avisos já agendados precisam mudar também
    return input.bonus && !eraAtivo ? renovado : withFlow(renovado);
  }

  const criado = await prisma.membership.create({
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
  return input.bonus ? criado : withFlow(criado);
}

/** Agenda as etapas "vencendo"/"vencido" do fluxo para este acesso. */
async function withFlow<T extends { id: string; botId: string; telegramUserId: string; expiresAt: Date }>(m: T) {
  try {
    const { onMembershipFlow } = await import("./flow-steps");
    await onMembershipFlow(m);
  } catch (e) {
    console.error("[flow_steps] acesso", e);
  }
  return m;
}

export async function deliverMembershipInvite(membershipId: string) {
  const membership = await prisma.membership.findUnique({
    where: { id: membershipId },
    include: { bot: true, channel: true, plan: true },
  });
  if (!membership) throw new Error("Membership não encontrada");
  if (membership.channel.chatId.startsWith("pending:")) {
    throw new Error("Canal ainda não vinculado");
  }

  const tg = createTelegramClient(membership.bot.tokenEnc);
  const chatId = Number(membership.telegramUserId);
  try {
    await tg.api.unbanChatMember(membership.channel.chatId, chatId);
  } catch {
    // ignore
  }

  const link = await createChannelInvite(membership.bot.tokenEnc, membership.channel.chatId, {
    name: `mbr-${membership.id.slice(0, 6)}-${Date.now().toString().slice(-4)}`,
    memberLimit: 1,
    expireDate: Math.floor(Date.now() / 1000) + 24 * 3600,
  });

  await prisma.inviteLink.create({
    data: {
      channelId: membership.channelId,
      planId: membership.planId,
      inviteUrl: link.invite_link,
      memberLimit: 1,
      expireDate: new Date(Date.now() + 24 * 3600 * 1000),
    },
  });

  await enviarEntrega(
    tg.api,
    chatId,
    mensagemComLinks(
      membership.plan?.deliveryMessage,
      `Acesso liberado ✅\nCanal: <b>${escaparHtml(membership.channel.title)}</b>\n\nEntre pelo link:\n${link.invite_link}`,
      [{ titulo: membership.channel.title, url: link.invite_link }],
    ),
  );

  return { inviteUrl: link.invite_link };
}

export async function moveMembership(input: {
  membershipId: string;
  targetChannelId: string;
  kickFromOld?: boolean;
}) {
  const current = await prisma.membership.findUnique({
    where: { id: input.membershipId },
    include: { bot: true, channel: true, plan: true },
  });
  if (!current) throw new Error("Membership não encontrada");
  if (current.status !== "active") throw new Error("Só membros ativos podem ser movidos");

  const target = await prisma.channel.findUnique({ where: { id: input.targetChannelId } });
  if (!target || target.botId !== current.botId) {
    throw new Error("Canal destino inválido para este bot");
  }
  if (target.id === current.channelId) throw new Error("Membro já está neste canal");

  const remainingMs = current.expiresAt.getTime() - Date.now();
  const durationDays = Math.max(1, Math.ceil(remainingMs / (24 * 3600 * 1000)));

  const next = await grantMembership({
    botId: current.botId,
    channelId: target.id,
    telegramUserId: current.telegramUserId,
    telegramUsername: current.telegramUsername,
    planId: current.planId,
    durationDays,
  });

  // preserva expiração exata remanescente
  const moved = await prisma.membership.update({
    where: { id: next.id },
    data: { expiresAt: current.expiresAt },
  });
  // os avisos do canal antigo deixam de valer (antes de reagendar, para não ocuparem o horário dos novos)
  const { cancelMembershipFlow } = await import("./flow-steps");
  await cancelMembershipFlow(current);
  await withFlow(moved);

  await deliverMembershipInvite(moved.id);

  if (input.kickFromOld !== false) {
    await revokeMembership(current.id, true);
  } else {
    await prisma.membership.update({
      where: { id: current.id },
      data: { status: "revoked", revokedAt: new Date() },
    });
  }

  await prisma.auditLog.create({
    data: {
      botId: current.botId,
      action: "membership.moved",
      meta: JSON.stringify({
        from: current.channelId,
        to: target.id,
        telegramUserId: current.telegramUserId,
        membershipId: moved.id,
      }),
    },
  });

  return moved;
}

export async function revokeMembership(id: string, kick = true) {
  const membership = await prisma.membership.findUnique({
    where: { id },
    include: { bot: true, channel: true },
  });
  if (!membership) throw new Error("Membership não encontrada");

  let kickOk = true;
  if (kick && membership.bot.isActive && !membership.channel.chatId.startsWith("pending:")) {
    try {
      await kickMember(
        membership.bot.tokenEnc,
        membership.channel.chatId,
        Number(membership.telegramUserId),
      );
    } catch {
      kickOk = false;
    }
  }

  return prisma.membership.update({
    where: { id },
    data: kickOk
      ? { status: "revoked", revokedAt: new Date() }
      : { status: "revoke_pending", revokedAt: new Date() },
  });
}

export async function expireDueMemberships() {
  const due = await prisma.membership.findMany({
    where: {
      OR: [
        { status: "active", expiresAt: { lte: new Date() } },
        { status: "expire_pending" },
        { status: "revoke_pending" },
      ],
    },
    include: { bot: true, channel: true },
    take: 100,
  });

  let kicked = 0;
  let pendingKick = 0;
  for (const m of due) {
    if (!m.bot.isActive || m.channel.chatId.startsWith("pending:")) {
      await prisma.membership.update({
        where: { id: m.id },
        data: {
          status: m.status === "revoke_pending" ? "revoke_pending" : "expire_pending",
        },
      });
      pendingKick += 1;
      continue;
    }

    let kickOk = true;
    try {
      await kickMember(m.bot.tokenEnc, m.channel.chatId, Number(m.telegramUserId));
      kicked += 1;
    } catch {
      kickOk = false;
      pendingKick += 1;
    }

    const nextStatus = m.status === "revoke_pending" || m.status === "revoked"
      ? kickOk
        ? "revoked"
        : "revoke_pending"
      : kickOk
        ? "expired"
        : "expire_pending";

    await prisma.membership.update({
      where: { id: m.id },
      data: {
        status: nextStatus,
        revokedAt: kickOk ? new Date() : m.revokedAt,
      },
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

import { prisma } from "./prisma";
import { grantMembership } from "./memberships";
import { createChannelInvite, createTelegramClient, kickMember } from "./telegram";

export async function deliverPlanAccess(input: {
  botId: string;
  planId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
}) {
  const plan = await prisma.plan.findUnique({
    where: { id: input.planId },
    include: { channel: true, bot: true },
  });
  if (!plan || !plan.bot) throw new Error("Plano inválido");

  const bot = plan.bot;
  const tg = createTelegramClient(bot.tokenEnc);
  const chatId = Number(input.telegramUserId);

  if (plan.deliveryType === "link" && plan.deliveryLink) {
    await tg.api.sendMessage(chatId, plan.deliveryMessage || `Seu acesso: ${plan.deliveryLink}`);
    return { type: "link", url: plan.deliveryLink };
  }

  if (plan.deliveryType === "message") {
    await tg.api.sendMessage(chatId, plan.deliveryMessage || `Acesso liberado: ${plan.name}`);
    return { type: "message" };
  }

  if (!plan.channelId || !plan.channel) {
    await tg.api.sendMessage(chatId, `Pagamento confirmado: ${plan.name}. Configure o canal do plano.`);
    return { type: "none" };
  }

  if (plan.channel.chatId.startsWith("pending:")) {
    await tg.api.sendMessage(
      chatId,
      `Pagamento confirmado: ${plan.name}. Canal ainda não vinculado (Chat ID pendente).`,
    );
    return { type: "none" };
  }

  const membership = await grantMembership({
    botId: bot.id,
    channelId: plan.channelId,
    planId: plan.id,
    telegramUserId: input.telegramUserId,
    telegramUsername: input.telegramUsername,
    durationDays: plan.durationDays || 3650,
  });

  // tenta liberar bloqueio anterior
  try {
    await tg.api.unbanChatMember(plan.channel.chatId, chatId);
  } catch {
    // ignore
  }

  const link = await createChannelInvite(bot.tokenEnc, plan.channel.chatId, {
    name: `plan-${plan.id.slice(0, 6)}-${Date.now().toString().slice(-4)}`,
    memberLimit: 1,
    expireDate: Math.floor(Date.now() / 1000) + 24 * 3600,
  });

  await prisma.inviteLink.create({
    data: {
      channelId: plan.channelId,
      planId: plan.id,
      inviteUrl: link.invite_link,
      memberLimit: 1,
      expireDate: new Date(Date.now() + 24 * 3600 * 1000),
    },
  });

  await tg.api.sendMessage(
    chatId,
    plan.deliveryMessage ||
      `Pagamento aprovado! ✅\nPlano: <b>${plan.name}</b>\n\nEntre no canal (entregável):\n${link.invite_link}`,
    { parse_mode: "HTML" },
  );

  return {
    type: plan.accessMethod === "invite_link" ? "invite" : "auto_invite",
    membershipId: membership.id,
    url: link.invite_link,
  };
}

export async function notifySale(botId: string, text: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot?.notifyChatId) return;
  try {
    const tg = createTelegramClient(bot.tokenEnc);
    await tg.api.sendMessage(bot.notifyChatId, text);
  } catch {
    // ignore
  }
  if (bot.externalWebhookUrl) {
    try {
      await fetch(bot.externalWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "sale", text, botId }),
      });
    } catch {
      // ignore
    }
  }
}

export { kickMember };

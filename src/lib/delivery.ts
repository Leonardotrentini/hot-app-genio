import { prisma } from "./prisma";
import { grantMembership } from "./memberships";
import { createChannelInvite, createTelegramClient, kickMember } from "./telegram";

function parseExtraChannelIds(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

export function planDeliveryChannelIds(plan: {
  channelId: string | null;
  extraChannelIdsJson?: string | null;
}): string[] {
  const ids = [plan.channelId, ...parseExtraChannelIds(plan.extraChannelIdsJson)].filter(
    (id): id is string => Boolean(id),
  );
  return [...new Set(ids)];
}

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

  if (plan.deliveryType === "manual") {
    // entrega feita à mão pela equipe (listar_pedidos_para_entrega / marcar_entregue)
    await tg.api.sendMessage(
      chatId,
      plan.deliveryMessage || `Pagamento confirmado ✅\n${plan.name}\n\nSeu conteúdo vai ser enviado aqui em breve.`,
      { parse_mode: "HTML" },
    );
    return { type: "manual" };
  }

  if (plan.deliveryType === "message") {
    await tg.api.sendMessage(chatId, plan.deliveryMessage || `Acesso liberado: ${plan.name}`, { parse_mode: "HTML" });
    return { type: "message" };
  }

  const channelIds = planDeliveryChannelIds(plan);
  if (channelIds.length === 0) {
    // plano sem canal: a própria mensagem de entrega é o produto
    if (plan.deliveryMessage) {
      await tg.api.sendMessage(chatId, plan.deliveryMessage, { parse_mode: "HTML" });
      return { type: "message" };
    }
    await tg.api.sendMessage(chatId, `Pagamento confirmado ✅\n${plan.name}\n\nSeu conteúdo vai ser enviado aqui em breve.`);
    return { type: "none" };
  }

  const channels = await prisma.channel.findMany({
    where: { id: { in: channelIds }, botId: bot.id },
  });
  const byId = new Map(channels.map((c) => [c.id, c]));

  const delivered: Array<{
    channelId: string;
    membershipId: string;
    url: string;
    title: string;
  }> = [];
  const skipped: Array<{ channelId: string; reason: string }> = [];

  for (const id of channelIds) {
    const channel = byId.get(id);
    if (!channel) {
      skipped.push({ channelId: id, reason: "Canal não encontrado neste bot" });
      continue;
    }
    if (channel.chatId.startsWith("pending:")) {
      skipped.push({ channelId: id, reason: "Canal sem Chat ID real" });
      continue;
    }

    const membership = await grantMembership({
      botId: bot.id,
      channelId: channel.id,
      planId: plan.id,
      telegramUserId: input.telegramUserId,
      telegramUsername: input.telegramUsername,
      durationDays: plan.durationDays || 3650,
    });

    try {
      await tg.api.unbanChatMember(channel.chatId, chatId);
    } catch {
      // ignore
    }

    const link = await createChannelInvite(bot.tokenEnc, channel.chatId, {
      name: `plan-${plan.id.slice(0, 6)}-${channel.id.slice(0, 4)}-${Date.now().toString().slice(-4)}`,
      memberLimit: 1,
      expireDate: Math.floor(Date.now() / 1000) + 24 * 3600,
    });

    await prisma.inviteLink.create({
      data: {
        channelId: channel.id,
        planId: plan.id,
        inviteUrl: link.invite_link,
        memberLimit: 1,
        expireDate: new Date(Date.now() + 24 * 3600 * 1000),
      },
    });

    delivered.push({
      channelId: channel.id,
      membershipId: membership.id,
      url: link.invite_link,
      title: channel.title,
    });
  }

  if (delivered.length === 0) {
    const reason = skipped.map((s) => s.reason).join("; ") || "Nenhum canal válido";
    await tg.api.sendMessage(
      chatId,
      `Pagamento confirmado: ${plan.name}. Não foi possível liberar o canal: ${reason}`,
    );
    return { type: "none", skipped };
  }

  const linksBlock = delivered
    .map((d) => `• <b>${d.title}</b>\n${d.url}`)
    .join("\n\n");

  await tg.api.sendMessage(
    chatId,
    plan.deliveryMessage ||
      `Pagamento aprovado! ✅\nPlano: <b>${plan.name}</b>\n\nEntre no(s) canal(is) entregável(is):\n\n${linksBlock}`,
    { parse_mode: "HTML" },
  );

  return {
    type: plan.accessMethod === "invite_link" ? "invite" : "auto_invite",
    membershipIds: delivered.map((d) => d.membershipId),
    urls: delivered.map((d) => d.url),
    delivered,
    skipped,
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
      const { assertSafeExternalUrl } = await import("./security");
      const safeUrl = assertSafeExternalUrl(bot.externalWebhookUrl);
      await fetch(safeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "sale", text, botId }),
      });
    } catch {
      // ignore invalid/unsafe URL
    }
  }
}

export { kickMember };

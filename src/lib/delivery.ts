import { enviarEntrega, escaparHtml, mensagemComLinks } from "./mensagem-entrega";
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

/** Libera um canal para a pessoa: grava o acesso e cria um convite só dela (1 uso, 24 h). */
export async function liberarCanal(input: {
  bot: { id: string; tokenEnc: string };
  canal: { id: string; chatId: string };
  planId: string;
  durationDays: number;
  telegramUserId: string;
  telegramUsername?: string | null;
  /** canal de bônus: não troca o plano do acesso nem agenda avisos de vencimento próprios */
  bonus?: boolean;
}) {
  const { bot, canal } = input;
  const membership = await grantMembership({
    botId: bot.id,
    channelId: canal.id,
    planId: input.bonus ? null : input.planId,
    telegramUserId: input.telegramUserId,
    telegramUsername: input.telegramUsername,
    durationDays: input.durationDays || 3650,
    bonus: input.bonus,
  });

  try {
    await createTelegramClient(bot.tokenEnc).api.unbanChatMember(canal.chatId, Number(input.telegramUserId));
  } catch {
    // ignore
  }

  const link = await createChannelInvite(bot.tokenEnc, canal.chatId, {
    name: `plan-${input.planId.slice(0, 6)}-${canal.id.slice(0, 4)}-${Date.now().toString().slice(-4)}`,
    memberLimit: 1,
    expireDate: Math.floor(Date.now() / 1000) + 24 * 3600,
  });

  await prisma.inviteLink.create({
    data: {
      channelId: canal.id,
      planId: input.planId,
      inviteUrl: link.invite_link,
      memberLimit: 1,
      expireDate: new Date(Date.now() + 24 * 3600 * 1000),
    },
  });
  return { membership, url: link.invite_link };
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
    await tg.api.sendMessage(chatId, (plan.deliveryMessage || "").includes(plan.deliveryLink)
      ? plan.deliveryMessage!
      : `${plan.deliveryMessage || "Seu acesso:"}\n\n${plan.deliveryLink}`);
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

    const { membership, url } = await liberarCanal({
      bot,
      canal: channel,
      planId: plan.id,
      durationDays: plan.durationDays,
      telegramUserId: input.telegramUserId,
      telegramUsername: input.telegramUsername,
    });

    delivered.push({
      channelId: channel.id,
      membershipId: membership.id,
      url,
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

  await enviarEntrega(
    tg.api,
    chatId,
    mensagemComLinks(
      plan.deliveryMessage,
      `Pagamento aprovado! ✅\nPlano: <b>${escaparHtml(plan.name)}</b>\n\nEntre no(s) canal(is) entregável(is):`,
      delivered.map((d) => ({ titulo: d.title, url: d.url })),
    ),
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

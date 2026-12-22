import { InlineKeyboard, type Api } from "grammy";
import { botoesDoStart, efeitoDe } from "./botoes";
import { erroDeHtml, escaparHtml } from "./mensagem-entrega";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { createPixCharge, formatBRL, PIX_VALIDADE_MS, valorCobrado } from "./amplopay";
import { confirmarPedido, pedirConferencia } from "./confirmar-pagamento";
import { deliverPlanAccess, notifySale } from "./delivery";
import { logMessage } from "./conversations";
import { atribuicao, registrarEvento, registrarPixPago, registrarReacoes, registrarStart } from "./events";
import { botoesPix } from "./pix-botao";
import { isBlockedError } from "./tg-throttle";
import { depoisDaResposta, pegarTrava, soltarTrava } from "./travas";

function fillPix(template: string, vars: Record<string, string>) {
  return template
    .replaceAll("{plan}", vars.plan || "")
    .replaceAll("{value}", vars.value || "")
    .replaceAll("{minutes}", vars.minutes || "30")
    .replaceAll("{pix}", vars.pix || "")
    .replaceAll("\\n", "\n");
}

async function getPixSettings() {
  return prisma.pixSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

export async function sendWelcome(botId: string, chatId: number, username?: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return;
  const tg = createTelegramClient(bot.tokenEnc);
  const { montarTeclado } = await import("./flow-steps");
  const kb = await montarTeclado(botId, botoesDoStart(bot));

  let texto = bot.startMessage;
  let efeito: string | undefined = efeitoDe(bot.startEfeito)?.telegramId;
  let semTags = false;
  /** Efeito recusado pelo Telegram ou formatação inválida não podem deixar a pessoa sem resposta. */
  const tentar = async (enviar: () => Promise<unknown>) => {
    for (;;) {
      try {
        return await enviar();
      } catch (e) {
        if (efeito && /effect/i.test(e instanceof Error ? e.message : "")) efeito = undefined;
        else if (!semTags && erroDeHtml(e)) {
          semTags = true;
          texto = escaparHtml(texto.replace(/<\/?(b|i|u|s|tg-spoiler)>/g, ""));
        } else throw e;
      }
    }
  };

  let sentWithMedia = false;
  if (bot.startMediaId) {
    try {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(bot.id, [bot.startMediaId]);
      const apagar = bot.startApagarAposSegundos ?? null;
      const mediaMessageIds: number[] = [];
      await tentar(() =>
        sendLibraryMedia(tg.api, chatId, items, {
          text: texto,
          replyMarkup: kb,
          spoiler: bot.startSpoiler,
          proteger: bot.startProtegerConteudo,
          efeitoId: efeito,
          // com "apagar", o botão vai à parte para continuar no chat
          botoesSeparados: Boolean(apagar) && Boolean(kb),
          mediaMessageIds,
        }),
      );
      sentWithMedia = true;
      if (apagar) {
        const { agendarApagar } = await import("./pending-deletions");
        await agendarApagar({ botId: bot.id, chatId, messageIds: mediaMessageIds, segundos: apagar, api: tg.api });
      }
    } catch (e) {
      console.error("[start] mídia da biblioteca falhou, enviando só texto", e);
    }
  }
  if (!sentWithMedia) {
    await tentar(() =>
      tg.api.sendMessage(chatId, texto, { reply_markup: kb, parse_mode: "HTML", ...(efeito ? { message_effect_id: efeito } : {}) }),
    );
  }
  await logMessage({
    botId,
    telegramUserId: String(chatId),
    telegramUsername: username,
    direction: "bot",
    text: bot.startMessage,
  });
}

export async function sendPlans(
  botId: string,
  chatId: number,
  opts?: { discountPct?: number; prefix?: string },
) {
  const plans = await prisma.plan.findMany({
    where: { botId, isActive: true },
    orderBy: { priceCents: "asc" },
  });
  const tgBot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!tgBot) return;
  const tg = createTelegramClient(tgBot.tokenEnc);

  if (!plans.length) {
    await tg.api.sendMessage(chatId, "Nenhum plano ativo. Cadastre planos no painel.");
    return;
  }

  const kb = new InlineKeyboard();
  const lines: string[] = [opts?.prefix || "Escolha um plano:"];
  for (const p of plans) {
    const price = opts?.discountPct
      ? Math.round(p.priceCents * (1 - opts.discountPct / 100))
      : p.priceCents;
    const label = `${p.name} — ${formatBRL(price)}`;
    lines.push(`• ${label}`);
    kb.text(label, `buy:${p.id}:${opts?.discountPct || 0}`).row();
  }

  await tg.api.sendMessage(chatId, lines.join("\n"), { reply_markup: kb });
  await logMessage({
    botId,
    telegramUserId: String(chatId),
    direction: "bot",
    text: lines.join("\n"),
  });
}

async function maybeOrderBump(botId: string, chatId: number, planId: string) {
  const plan = await prisma.plan.findUnique({ where: { id: planId } });
  if (!plan) return false;

  if (plan.customBumpJson) {
    try {
      const bump = JSON.parse(plan.customBumpJson);
      if (bump?.enabled === false) return false;
    } catch {
      // ignore
    }
  }

  const bump = await prisma.offer.findFirst({
    where: { botId, type: "order_bump", stage: "initial", isActive: true },
  });
  if (!bump) return false;

  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return false;
  const tg = createTelegramClient(bot.tokenEnc);
  const kb = new InlineKeyboard()
    .text("✅ Quero adicionar!", `bump_yes:${planId}`)
    .row()
    .text("❌ Não, obrigado", `bump_no:${planId}`);

  const msg =
    bump.message ||
    `Oferta especial!${bump.priceCents ? ` + ${formatBRL(bump.priceCents)}` : ""}`;
  await tg.api.sendMessage(chatId, msg, { reply_markup: kb, parse_mode: "HTML" });
  await logMessage({ botId, telegramUserId: String(chatId), direction: "bot", text: msg });
  return true;
}

type PixInput = {
  botId: string;
  planId: string;
  chatId: number;
  username?: string;
  type?: string;
  discountPct?: number;
  extraCents?: number;
  offerId?: string;
  /** Já existe um PIX igual e ainda válido: reenvia esse em vez de criar outra cobrança. */
  reaproveitar?: boolean;
};

/** PIX com menos que isso para vencer não é reenviado: não daria tempo de pagar. */
const PIX_MARGEM_MS = 60_000;

/** PIX pendente e válido do lead para o mesmo plano, valor e tipo de compra. */
async function pixPendenteIgual(input: PixInput, amountCents: number) {
  const agora = Date.now();
  return prisma.order.findFirst({
    where: {
      botId: input.botId,
      telegramUserId: String(input.chatId),
      planId: input.planId,
      amountCents,
      type: input.type || "principal",
      offerId: input.offerId ?? null,
      status: "pending",
      pixCopyPaste: { not: null },
      OR: [
        { expiresAt: { gt: new Date(agora + PIX_MARGEM_MS) } },
        { expiresAt: null, createdAt: { gt: new Date(agora - PIX_VALIDADE_MS + PIX_MARGEM_MS) } },
      ],
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createAndSendPix(input: PixInput) {
  const plan = await prisma.plan.findUnique({ where: { id: input.planId }, include: { bot: true } });
  if (!plan?.bot) return;
  const { bot } = plan;
  let amount = input.discountPct
    ? Math.round(plan.priceCents * (1 - input.discountPct / 100))
    : plan.priceCents;
  if (input.extraCents) amount += input.extraCents;

  const pendente = input.reaproveitar ? await pixPendenteIgual(input, valorCobrado(amount)) : null;
  if (pendente) {
    await enviarPix(input, bot.tokenEnc, plan.name, pendente);
    await depoisDaResposta(() => registrarPixNaConversa(input, pendente, "reenviado"));
    return pendente;
  }

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const charge = await createPixCharge({
    amountCents: amount,
    description: `${plan.name} - ${bot.name}`,
    customerName: input.username || `tg_${input.chatId}`,
    customerEmail: `tg${input.chatId}@hotops.local`,
    productId: plan.amplopayExternalId || plan.id,
    callbackUrl: `${appUrl}/api/webhooks/amplopay`,
  });
  amount = charge.amountCents;

  const order = await prisma.order.create({
    data: {
      botId: input.botId,
      planId: plan.id,
      telegramUserId: String(input.chatId),
      telegramUsername: input.username || null,
      amountCents: amount,
      type: input.type || "principal",
      offerId: input.offerId ?? null,
      status: "pending",
      provider: charge.mock ? "mock" : "amplopay",
      amplopayId: charge.id,
      amplopayIdentifier: charge.identifier,
      pixCopyPaste: charge.copyPaste,
      pixQrBase64: charge.qrBase64,
      pixQrImageUrl: charge.qrImageUrl,
      expiresAt: charge.expiresAt,
    },
  });

  // o PIX já existe: evento, conversão e recuperação valem mesmo se o envio falhar, menos para quem bloqueou o bot
  let bloqueou = false;
  try {
    await enviarPix(input, bot.tokenEnc, plan.name, order);
  } catch (e) {
    bloqueou = isBlockedError(e);
    throw e;
  } finally {
    await depoisDaResposta(() => registrarPixGerado(input, order, plan.name, { agendar: !bloqueou }));
  }
  return order;
}

type PedidoPix = {
  id: string;
  type: string;
  amountCents: number;
  pixCopyPaste: string | null;
  pixQrImageUrl: string | null;
  createdAt: Date;
  expiresAt: Date | null;
};

/** Mensagens do PIX: instrução, QR e, por último, o código uma vez só com os botões de copiar e verificar. */
async function enviarPix(input: PixInput, tokenEnc: string, planName: string, order: PedidoPix) {
  const pixCfg = await getPixSettings();
  const tg = createTelegramClient(tokenEnc);
  const copyPaste = order.pixCopyPaste || "";
  const vence = order.expiresAt?.getTime() ?? order.createdAt.getTime() + PIX_VALIDADE_MS;
  const minutes = String(Math.max(1, Math.round((vence - Date.now()) / 60000)));
  const vars = {
    plan: planName,
    value: formatBRL(order.amountCents).replace("R$", "").trim(),
    minutes,
    pix: copyPaste,
  };

  const instruction = fillPix(pixCfg.instructionMessage, vars);
  await tg.api.sendMessage(input.chatId, instruction, { parse_mode: "Markdown" });

  if (!pixCfg.disableQr && order.pixQrImageUrl) {
    try {
      await tg.api.sendPhoto(input.chatId, order.pixQrImageUrl, { caption: "QR Code PIX" });
    } catch {
      // ignore
    }
  }

  const partes = [
    ...(pixCfg.humanizedMode ? [] : [pixCfg.copyLabel]),
    `<pre>${escaparHtml(copyPaste)}</pre>`,
    escaparHtml(pixCfg.expireMessage.replace("{minutes}", minutes)),
  ];
  await tg.api.sendMessage(input.chatId, partes.filter(Boolean).join("\n\n"), {
    parse_mode: "HTML",
    reply_markup: botoesPix(order, { copiar: pixCfg.copyButton, verificar: pixCfg.verifyButton }),
  });
}

function registrarPixNaConversa(input: PixInput, order: PedidoPix, acao: "gerado" | "reenviado") {
  return logMessage({
    botId: input.botId,
    telegramUserId: String(input.chatId),
    telegramUsername: input.username,
    direction: "bot",
    text: `PIX ${formatBRL(order.amountCents)} ${acao} (${order.type})`,
  });
}

/** O que não pode atrasar o PIX na tela do lead: recuperação, evento, conversão e registro na conversa. */
async function registrarPixGerado(input: PixInput, order: PedidoPix, planName: string, opts: { agendar: boolean }) {
  const telegramUserId = String(input.chatId);
  if (opts.agendar) {
    try {
      const { schedulePixCadence } = await import("./followups");
      await schedulePixCadence({ botId: input.botId, orderId: order.id, telegramUserId, descontoPct: input.discountPct });
    } catch (e) {
      console.error("[pix] recuperação não agendada", order.id, e instanceof Error ? e.message : e);
    }
  }

  const attr = await atribuicao(input.botId, telegramUserId);
  await registrarEvento({
    tipo: "pix_gerado",
    botId: input.botId,
    telegramUserId,
    orderId: order.id,
    valorCents: order.amountCents,
    origem: attr.origem,
    stepId: attr.stepId,
    meta: { tipoPedido: order.type, planId: input.planId, ...(input.discountPct ? { descontoPct: input.discountPct } : {}) },
  });
  const { dispararConversao } = await import("./tracking");
  await dispararConversao({
    tipo: "pix_gerado",
    botId: input.botId,
    telegramUserId,
    orderId: order.id,
    valorCents: order.amountCents,
    planName,
  });
  // logMessage reativa o lead: não pode desfazer o bloqueio que acabou de ser marcado
  if (opts.agendar) await registrarPixNaConversa(input, order, "gerado");
}

/** Validade da trava do PIX, caso a função morra sem soltar (o gateway pode levar uns 30 s com as novas tentativas). */
const TRAVA_PIX_MS = 90_000;

/** Clique de compra: responde na hora e nunca gera dois PIX ao mesmo tempo para a mesma pessoa. */
async function pixPorClique(api: Api, input: PixInput, mensagemDeErro: (err: string) => string) {
  const trava = `pix:${input.botId}:${input.chatId}`;
  if (!(await pegarTrava(trava, TRAVA_PIX_MS))) {
    await api.sendMessage(input.chatId, "seu Pix já está sendo gerado 💕");
    return;
  }
  try {
    await api.sendMessage(input.chatId, "⏳ Gerando seu acesso, amor… só um instante 💕");
    await createAndSendPix({ ...input, reaproveitar: true });
  } catch (e) {
    if (isBlockedError(e)) throw e; // o webhook marca o bloqueio
    await api.sendMessage(input.chatId, mensagemDeErro(e instanceof Error ? e.message : String(e)));
  } finally {
    await soltarTrava(trava);
  }
}

async function sendDownsell(botId: string, chatId: number) {
  const offer = await prisma.offer.findFirst({
    where: { botId, type: "downsell", isActive: true },
  });
  const discount = offer?.discountPct || 5;
  const prefix =
    offer?.message || `😉 Que tal Promo ${discount}%? Oferta especial!`;
  await sendPlans(botId, chatId, { discountPct: discount, prefix });
}

/** Entrega do order bump: mensagem própria da oferta (pedidos antigos sem offerId usam o bump ativo do bot). */
async function deliverBump(order: { id: string; botId: string; telegramUserId: string; offerId?: string | null; bot: { tokenEnc: string } }) {
  const offer = order.offerId
    ? await prisma.offer.findUnique({ where: { id: order.offerId } })
    : await prisma.offer.findFirst({ where: { botId: order.botId, type: "order_bump", stage: "initial" }, orderBy: { updatedAt: "desc" } });
  if (!offer?.deliveryMessage) return false;
  const tg = createTelegramClient(order.bot.tokenEnc);
  await tg.api.sendMessage(Number(order.telegramUserId), offer.deliveryMessage, { parse_mode: "HTML" });
  await logMessage({ botId: order.botId, telegramUserId: order.telegramUserId, direction: "bot", text: offer.deliveryMessage });
  return true;
}

export async function markOrderPaid(orderId: string) {
  const claimed = await prisma.order.updateMany({
    where: { id: orderId, status: { not: "paid" } },
    data: { status: "paid", paidAt: new Date() },
  });
  if (claimed.count === 0) {
    return prisma.order.findUnique({ where: { id: orderId }, include: { plan: true, bot: true } });
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { plan: true, bot: true },
  });
  if (!order) return null;
  await registrarPixPago(order);

  const { cancelOrderFollowUps } = await import("./followups");
  await cancelOrderFollowUps(orderId);
  try {
    const { onPaidFlow } = await import("./flow-steps");
    await onPaidFlow(order.botId, order.telegramUserId);
  } catch (e) {
    console.error("[flow_steps] compra", e);
  }

  let deliveryError: string | null = null;
  try {
    await deliverPlanAccess({
      botId: order.botId,
      planId: order.planId,
      telegramUserId: order.telegramUserId,
      telegramUsername: order.telegramUsername,
    });
  } catch (e) {
    deliveryError = e instanceof Error ? e.message : String(e);
    console.error("[markOrderPaid] entrega falhou", order.id, deliveryError);
  }

  if (order.type === "order_bump") {
    try {
      await deliverBump(order);
    } catch (e) {
      console.error("[markOrderPaid] entrega do order bump falhou", order.id, e);
    }
  }

  // só aqui (uma vez por pagamento): a reentrega automática de acesso não repete os bônus
  let bonusAviso = "";
  try {
    const { entregarBonus } = await import("./bonus-entrega");
    const { manuais, falhas } = await entregarBonus(order);
    const pendentes = [...new Set([...manuais, ...falhas])];
    if (pendentes.length) {
      await prisma.order.update({ where: { id: order.id }, data: { bonusManual: pendentes.join(", ") } });
      bonusAviso =
        `\n🎁 Bônus para você entregar: ${pendentes.join(", ")}` + (falhas.length ? `\n⚠️ O bot não conseguiu enviar: ${falhas.join(", ")}` : "");
    }
  } catch (e) {
    console.error("[markOrderPaid] bônus", order.id, e);
  }

  await prisma.lead.updateMany({
    where: { botId: order.botId, telegramUserId: order.telegramUserId },
    data: { status: "customer" },
  });

  await notifySale(
    order.botId,
    `💰 Venda aprovada\nBot: ${order.bot.name}\nPlano: ${order.plan.name}\nValor: ${formatBRL(order.amountCents)}\nTipo: ${order.type}\nUser: ${order.telegramUsername || order.telegramUserId}${
      deliveryError ? `\n⚠️ Entrega: ${deliveryError.slice(0, 120)}` : ""
    }${bonusAviso}`,
  );

  const upsell = await prisma.offer.findFirst({
    where: { botId: order.botId, type: "upsell", isActive: true },
  });
  if (upsell) {
    const tg = createTelegramClient(order.bot.tokenEnc);
    let planIds: string[] = [];
    try {
      planIds = JSON.parse(upsell.planIdsJson || "[]");
    } catch {
      planIds = [];
    }
    const kb = new InlineKeyboard();
    if (planIds.length) {
      const plans = await prisma.plan.findMany({
        where: { id: { in: planIds }, isActive: true },
      });
      for (const p of plans) {
        const price = upsell.discountPct
          ? Math.round(p.priceCents * (1 - upsell.discountPct / 100))
          : upsell.priceCents || p.priceCents;
        kb.text(`${p.name} — ${formatBRL(price)}`, `buy:${p.id}:${upsell.discountPct || 0}`).row();
      }
    } else {
      kb.text("Ver oferta", "show_upsell");
    }
    await tg.api.sendMessage(
      Number(order.telegramUserId),
      upsell.message || "Oferta especial pós-compra!",
      { reply_markup: kb },
    );
  }

  return order;
}

export async function handleBotUpdate(botId: string, update: any) {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot || !bot.isActive) return;

  const tg = createTelegramClient(bot.tokenEnc);

  // x1: mensagens da conta pessoal conectada ao bot (não passam pelo fluxo nem são gravadas)
  if (update.business_connection || update.business_message) {
    const { tratarUpdateX1 } = await import("./x1");
    await tratarUpdateX1(botId, update, (id) => tg.api.getBusinessConnection(id));
    return;
  }

  // auto-link channel when added as admin
  async function linkChannelFromChat(c: { id: number | string; title?: string; type: string }) {
    if (!["channel", "supergroup", "group"].includes(c.type)) return null;
    const realChatId = String(c.id);
    const pending = await prisma.channel.findFirst({
      where: { botId, chatId: { startsWith: "pending:" }, isActive: true },
      orderBy: { createdAt: "desc" },
    });
    const existing = await prisma.channel.findUnique({
      where: { botId_chatId: { botId, chatId: realChatId } },
    });

    // já existe com chatId real + tem pending → funde (mantém invite/título do pending)
    if (pending && existing && pending.id !== existing.id) {
      await prisma.$transaction([
        prisma.plan.updateMany({
          where: { channelId: pending.id },
          data: { channelId: existing.id },
        }),
        prisma.membership.updateMany({
          where: { channelId: pending.id },
          data: { channelId: existing.id },
        }),
        prisma.inviteLink.updateMany({
          where: { channelId: pending.id },
          data: { channelId: existing.id },
        }),
        prisma.channelPost.updateMany({
          where: { channelId: pending.id },
          data: { channelId: existing.id },
        }),
        prisma.channel.update({
          where: { id: existing.id },
          data: {
            title: c.title || pending.title || existing.title,
            type: c.type,
            isActive: true,
            inviteLink: pending.inviteLink || existing.inviteLink,
          },
        }),
        prisma.channel.delete({ where: { id: pending.id } }),
      ]);
      return prisma.channel.findUnique({ where: { id: existing.id } });
    }

    if (pending && !existing) {
      return prisma.channel.update({
        where: { id: pending.id },
        data: {
          chatId: realChatId,
          title: c.title || pending.title,
          type: c.type,
          isActive: true,
        },
      });
    }

    return prisma.channel.upsert({
      where: { botId_chatId: { botId, chatId: realChatId } },
      update: { title: c.title || String(c.id), type: c.type, isActive: true },
      create: {
        botId,
        chatId: realChatId,
        title: c.title || String(c.id),
        type: c.type,
      },
    });
  }

  // quando o bot vira admin do canal, já vincula (e resolve pending)
  if (update.my_chat_member) {
    const m = update.my_chat_member;
    // registra o chat (adicionado, promovido, rebaixado ou removido) e confere o cofre
    try {
      const { recordChatMember } = await import("./vault");
      if (m.new_chat_member) await recordChatMember(botId, m.chat, m.new_chat_member);
    } catch (e) {
      console.error("[detected_chats]", e);
    }
    // no privado, "kicked" = a pessoa bloqueou o bot
    if (m.chat?.type === "private" && m.new_chat_member?.status === "kicked") {
      const { markBlocked } = await import("./flow-steps");
      await markBlocked(botId, String(m.chat.id)).catch((e) => console.error("[bloqueio]", e));
      return;
    }
    const isVault = bot.vaultChatId === String(m.chat?.id);
    if (
      !isVault &&
      (m.new_chat_member?.status === "administrator" || m.new_chat_member?.status === "member") &&
      ["channel", "supergroup", "group"].includes(m.chat.type)
    ) {
      await linkChannelFromChat(m.chat);
    }
  }

  // foto/vídeo postado à mão no canal-cofre entra na Biblioteca do bot (#pasta na legenda)
  if (update.channel_post && bot.vaultChatId && String(update.channel_post.chat?.id) === bot.vaultChatId) {
    try {
      const { capturarPostDoCofre } = await import("./media/cofre-captura");
      await capturarPostDoCofre(bot, update.channel_post);
    } catch (e) {
      console.error("[cofre] captura", e);
    }
    return;
  }

  // /vincular em grupo vem em message; em canal vem em channel_post
  const vincularMsg = update.message || update.channel_post;
  if (vincularMsg?.text?.startsWith("/vincular") && vincularMsg.chat) {
    const linked = await linkChannelFromChat(vincularMsg.chat);
    if (linked) {
      try {
        await tg.api.sendMessage(
          vincularMsg.chat.id,
          `✅ Canal vinculado ao HOT Ops.\nChat ID: ${linked.chatId}`,
        );
      } catch {
        // canal sem permissão de postar: ok, já salvou no banco
      }
    }
  }

  const msg = update.message;
  if (msg?.chat?.type === "private" && msg.from) {
    const chatId = msg.chat.id;
    const username = msg.from.username;
    await logMessage({
      botId,
      telegramUserId: String(chatId),
      telegramUsername: username,
      firstName: msg.from.first_name,
      lastName: msg.from.last_name,
      direction: "in",
      text: msg.text || msg.caption || "[mídia]",
      mediaType: msg.photo ? "photo" : msg.video ? "video" : undefined,
    });

    if (msg.text?.startsWith("/start")) {
      await registrarStart({ botId, telegramUserId: String(chatId), text: msg.text });
      // veio de um link do x1: a pessoa clicou para comprar → planos na hora, e o fluxo do bot segue agendado
      const { parseStartPayload } = await import("./events");
      const { startDoX1 } = await import("./x1");
      if (await startDoX1(parseStartPayload(msg.text)).catch(() => false)) {
        await sendPlans(botId, chatId);
        const { onStartFlow } = await import("./flow-steps");
        await onStartFlow(botId, chatId, { sendImmediate: false, semBoasVindas: true }).catch((e) => console.error("[flow_steps] start x1", e));
        return;
      }
      const { startBotFlow } = await import("./flow-runtime");
      const ran = await startBotFlow(botId, chatId, username);
      const { onStartFlow } = await import("./flow-steps");
      // etapas "start" imediatas substituem as boas-vindas; as demais são agendadas
      const sentSteps = await onStartFlow(botId, chatId, { sendImmediate: !ran }).catch((e) => {
        console.error("[flow_steps] start", e);
        return false;
      });
      if (!ran && !sentSteps) await sendWelcome(botId, chatId, username);
      return;
    }

    if (bot.autoRespostaTexto?.trim()) {
      const { autoResponder, ehTextoLivre } = await import("./auto-resposta");
      if (ehTextoLivre(msg.text)) await autoResponder({ botId, telegramUserId: String(chatId) });
      return;
    }
  }

  const cq = update.callback_query;
  if (cq?.data && cq.message?.chat) {
    const chatId = cq.message.chat.id;
    const username = cq.from?.username;
    const data = cq.data as string;
    await tg.api.answerCallbackQuery(cq.id).catch(() => undefined);
    const registrarClique = async () => {
      await logMessage({
        botId,
        telegramUserId: String(chatId),
        telegramUsername: username,
        direction: "in",
        text: `[callback] ${data}`,
      });
      if (cq.message.chat.type === "private") {
        const [acao, alvo] = data.split(":");
        await registrarEvento({
          tipo: "clique",
          botId,
          telegramUserId: String(chatId),
          meta: { acao, ...(alvo ? { alvo } : {}) },
        });
      }
    };
    // clique de compra: a pessoa está esperando o PIX, então o registro anda em paralelo
    const registro = registrarClique();
    const compra = /^(buy|bump_yes|bump_no):/.test(data);
    if (!compra) await registro;
    const registrado = registro.catch((e) => console.error("[clique]", e instanceof Error ? e.message : e));

    if (data.startsWith("flow:")) {
      const { handleFlowCallback } = await import("./flow-runtime");
      const handled = await handleFlowCallback({ botId, chatId, data, username });
      if (handled) return;
    }

    if (data === "show_plans") {
      const { handleFlowCallback } = await import("./flow-runtime");
      const handled = await handleFlowCallback({ botId, chatId, data: "flow:plans", username });
      if (!handled) await sendPlans(botId, chatId);
      return;
    }
    // "Ver planos" de uma etapa com desconto
    if (data.startsWith("show_plans:")) {
      const { limitarDesconto, textoPlanosPadrao } = await import("./botoes");
      const discountPct = limitarDesconto(data.split(":")[1]);
      await sendPlans(botId, chatId, { discountPct, prefix: textoPlanosPadrao(discountPct) });
      return;
    }
    if (data.startsWith("step:")) {
      const alvo = data.slice(5);
      const { enviarEtapaPorBotao } = await import("./flow-steps");
      const r = await enviarEtapaPorBotao(botId, chatId, alvo === "next" ? null : alvo);
      if (r === "nada") await sendPlans(botId, chatId);
      return;
    }
    if (data === "show_upsell") {
      const upsell = await prisma.offer.findFirst({
        where: { botId, type: "upsell", isActive: true },
      });
      await sendPlans(botId, chatId, {
        discountPct: upsell?.discountPct || undefined,
        prefix: upsell?.message || "🔥 Oferta exclusiva pós-compra:",
      });
      return;
    }

    if (data.startsWith("buy:")) {
      const [, planId, discountRaw] = data.split(":");
      const discountPct = Number(discountRaw || 0);
      const showedBump = discountPct === 0 ? await maybeOrderBump(botId, chatId, planId) : false;
      if (!showedBump) {
        await pixPorClique(
          tg.api,
          {
            botId,
            planId,
            chatId,
            username,
            type: discountPct > 0 ? "downsell" : "principal",
            discountPct: discountPct || undefined,
          },
          (err) =>
            err.includes("403")
              ? "⚠️ Gateway de pagamento temporariamente bloqueado. Tente de novo em 1 minuto."
              : `⚠️ Não consegui gerar o PIX agora. Tente novamente.\n\n${err.slice(0, 180)}`,
        ).finally(() => registrado);
      }
      await registrado;
      return;
    }

    if (data.startsWith("bump_yes:") || data.startsWith("bump_no:")) {
      const planId = data.split(":")[1];
      const type = data.startsWith("bump_yes:") ? "order_bump" : "principal";
      let extraCents = 0;
      let offerId: string | undefined;
      if (type === "order_bump") {
        const bump = await prisma.offer.findFirst({
          where: { botId, type: "order_bump", stage: "initial", isActive: true },
        });
        extraCents = bump?.priceCents || 0;
        offerId = bump?.id;
      }
      await pixPorClique(
        tg.api,
        { botId, planId, chatId, username, type, extraCents, offerId },
        (err) => `⚠️ Falha ao gerar PIX: ${err.slice(0, 180)}`,
      ).finally(() => registrado);
      return;
    }

    if (data.startsWith("verify:")) {
      const orderId = data.split(":")[1];
      const order = await prisma.order.findFirst({
        where: { id: orderId, botId, telegramUserId: String(chatId) },
      });
      if (!order) return;
      if (order.status === "paid") {
        await tg.api.sendMessage(chatId, "Pagamento já confirmado ✅");
        return;
      }
      if (order.provider === "mock") {
        await tg.api.sendMessage(
          chatId,
          "Aguardando pagamento (modo mock). No painel, marque como pago em Transações, ou envie /paguei.",
        );
        return;
      }
      if (order.amplopayId) {
        const situacao = await confirmarPedido(order);
        if (situacao === "pago") {
          await tg.api.sendMessage(chatId, "Pagamento confirmado ✅");
          return;
        }
        // não deu para consultar: o cron de 1 minuto confere e entrega sozinho
        if (situacao !== "nao_pago") await pedirConferencia(order.id);
      }
      await tg.api.sendMessage(chatId, "Ainda não identificamos o pagamento. Tente novamente em instantes.");
      return;
    }

    // botões de mensagens antigas (os novos copiam direto, sem passar por aqui)
    if (data.startsWith("copypix:")) {
      const orderId = data.split(":")[1];
      const order = await prisma.order.findFirst({
        where: { id: orderId, botId, telegramUserId: String(chatId) },
      });
      if (order?.pixCopyPaste) {
        await tg.api.sendMessage(chatId, `<pre>${order.pixCopyPaste}</pre>`, { parse_mode: "HTML" });
      }
      return;
    }
  }

  // join request: aprova se membership ativa
  if (update.chat_join_request) {
    const req = update.chat_join_request;
    const userId = String(req.from?.id || "");
    const channelChatId = String(req.chat?.id || "");
    if (userId && channelChatId) {
      const channel = await prisma.channel.findFirst({
        where: { botId, chatId: channelChatId },
      });
      if (channel) {
        const membership = await prisma.membership.findFirst({
          where: {
            botId,
            channelId: channel.id,
            telegramUserId: userId,
            status: "active",
            expiresAt: { gt: new Date() },
          },
        });
        if (membership) {
          try {
            await tg.api.approveChatJoinRequest(channelChatId, Number(userId));
          } catch {
            // ignore
          }
        }
      }
    }
  }

  // entra/sai do canal → sincroniza membership automaticamente
  if (update.chat_member) {
    const m = update.chat_member;
    const userId = String(m.new_chat_member?.user?.id || "");
    const channelChatId = String(m.chat?.id || "");
    const status = String(m.new_chat_member?.status || "");
    const username = m.new_chat_member?.user?.username || null;
    if (userId && channelChatId) {
      const channel = await prisma.channel.findFirst({
        where: { botId, chatId: channelChatId },
      });
      if (channel) {
        const existing = await prisma.membership.findUnique({
          where: {
            botId_channelId_telegramUserId: {
              botId,
              channelId: channel.id,
              telegramUserId: userId,
            },
          },
        });
        const oldStatus = String(m.old_chat_member?.status || "");
        const dentro = (s: string) => ["member", "administrator", "creator", "restricted"].includes(s);
        if (dentro(status) !== dentro(oldStatus)) {
          // convite exclusivo de um clique do /go (nome "c_<clique>") → liga o clique a quem entrou
          const { canalFechado, clickIdFromPayload, vincularClique, dispararConversao } = await import("./tracking");
          const inviteName = (m as { invite_link?: { name?: string } }).invite_link?.name;
          const codigo = clickIdFromPayload(inviteName);
          const click =
            codigo && dentro(status)
              ? await vincularClique(codigo, { telegramUserId: userId, botId, channelId: channel.id })
              : null;
          const clickId = click?.id ?? null;
          await registrarEvento({
            tipo: dentro(status) ? "canal_entrou" : "canal_saiu",
            botId,
            channelId: channel.id,
            telegramUserId: userId,
            meta: { de: oldStatus, para: status, ...(clickId ? { clickId } : {}) },
          });
          if (dentro(status)) {
            // conversão "entrou no grupo": só a 1ª entrada neste canal, e não em canal de plano nem cofre
            const entradas = await prisma.event
              .count({ where: { channelId: channel.id, telegramUserId: userId, tipo: "canal_entrou" } })
              .catch(() => 1);
            if (clickId || (entradas <= 1 && !(await canalFechado(channelChatId).catch(() => false)))) {
              await dispararConversao({
                tipo: "entrou_grupo",
                botId,
                telegramUserId: userId,
                channelId: channel.id,
                clickId,
              });
            }
          }
        }
        if (["member", "administrator", "restricted"].includes(status)) {
          if (existing && existing.status !== "active") {
            await prisma.membership.update({
              where: { id: existing.id },
              data: {
                status: "active",
                telegramUsername: username || existing.telegramUsername,
                revokedAt: null,
              },
            });
          } else if (existing && username && username !== existing.telegramUsername) {
            await prisma.membership.update({
              where: { id: existing.id },
              data: { telegramUsername: username },
            });
          }
        } else if (["left", "kicked"].includes(status) && existing?.status === "active") {
          await prisma.membership.update({
            where: { id: existing.id },
            data: { status: "revoked", revokedAt: new Date() },
          });
        }
      }
    }
  }

  // reações anônimas de posts do canal (bot admin + "message_reaction_count" no allowed_updates)
  if (update.message_reaction_count) {
    await registrarReacoes(botId, update.message_reaction_count);
  }

  // /paguei só em desenvolvimento + pedido mock
  if (msg?.text === "/paguei" && msg.chat?.type === "private") {
    if (process.env.NODE_ENV === "production") {
      await tg.api.sendMessage(
        msg.chat.id,
        "Use o botão Verificar pagamento ou aguarde a confirmação automática.",
      );
      return;
    }
    const pending = await prisma.order.findFirst({
      where: { botId, telegramUserId: String(msg.chat.id), status: "pending", provider: "mock" },
      orderBy: { createdAt: "desc" },
    });
    if (pending) {
      await markOrderPaid(pending.id);
      await tg.api.sendMessage(msg.chat.id, "Pagamento confirmado (mock) ✅");
    } else {
      await tg.api.sendMessage(
        msg.chat.id,
        "Nenhum PIX mock pendente. Em produção, use o botão Verificar ou aguarde o webhook.",
      );
    }
  }
}

/** Sem conseguir confirmar na AmploPay por este tempo depois do vencimento, vence assim mesmo. */
const VENCER_SEM_CONFIRMAR_MS = 24 * 3600_000;

/** Vence os PIX fora do prazo, só depois de a AmploPay confirmar que não foram pagos. */
export async function expirePendingOrdersAndDownsell() {
  let expired = 0;
  let downsells = 0;
  const due = await prisma.order.findMany({
    where: { status: "pending", expiresAt: { lte: new Date() } },
    orderBy: { expiresAt: "asc" },
    take: 250,
  });
  for (const o of due) {
    const situacao = await confirmarPedido(o);
    if (situacao === "pago") continue;
    if (situacao !== "nao_pago") {
      // não deu para consultar: fica pendente e a próxima rodada tenta de novo
      if (!o.expiresAt || Date.now() - o.expiresAt.getTime() < VENCER_SEM_CONFIRMAR_MS) continue;
      console.error("[pagamento] vencido sem confirmação da AmploPay", o.id);
    }

    const claimed = await prisma.order.updateMany({
      where: { id: o.id, status: "pending" },
      data: { status: "expired" },
    });
    if (claimed.count === 0) continue;
    expired += 1;
    await registrarEvento({
      tipo: "pix_expirado",
      botId: o.botId,
      telegramUserId: o.telegramUserId,
      orderId: o.id,
      valorCents: o.amountCents,
    });
    const { cancelOrderFollowUps } = await import("./followups");
    await cancelOrderFollowUps(o.id, { keepAfterExpiry: true });
    if (o.downsellSentAt) continue;
    // Pedidos com a recuperação nova: o desconto (se houver) vem das etapas configuradas.
    const hasRecovery = await prisma.followUp.count({
      where: { orderId: o.id, type: { in: ["pix_recovery", "pix_recovery_late"] } },
    });
    if (hasRecovery > 0) continue;
    // já gerou outro PIX: a conversa é sobre o mais novo
    const { temPixMaisNovo } = await import("./pix-recovery");
    if (await temPixMaisNovo(o.botId, o.telegramUserId, o.createdAt)) continue;
    try {
      await sendDownsell(o.botId, Number(o.telegramUserId));
      await prisma.order.update({
        where: { id: o.id },
        data: { downsellSentAt: new Date() },
      });
      downsells += 1;
    } catch {
      // ignore
    }
  }
  return { expired, downsells };
}

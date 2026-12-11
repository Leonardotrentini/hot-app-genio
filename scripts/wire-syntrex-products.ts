import { PrismaClient } from "@prisma/client";
import { syncPlanToAmploPay } from "../src/lib/amplopay";

const prisma = new PrismaClient();

type ProductSpec = {
  flow: "FRONT" | "VIP" | "CLOSE";
  name: string;
  priceCents: number;
  durationDays: number;
  billingType: "one_time" | "subscription";
  billingCycle?: string | null;
  channelKey: "previas" | "canal2" | "canal3" | "canal4";
  deliveryMessage?: string;
};

/** Canal 1 = prévias | Canal 2 = bot1 Front | Canal 3 = bot2 VIP | Canal 4 = bot3 Close */
const CHANNELS = {
  previas: {
    chatId: "-1005914009638",
    title: "previas - teste",
    type: "channel",
  },
  canal2: {
    chatId: "-1003869333546",
    title: "Acesso Daily Bruna |Preview",
    type: "channel",
  },
  canal3: {
    chatId: "-1004314838843",
    title: "Acesso VIP | SECRETS EXCLUSIVO",
    type: "channel",
  },
  canal4: {
    chatId: "-1004469932342",
    title: "Acesso VIP | EXCLUSIVO",
    type: "channel",
  },
} as const;

const PRODUCTS: ProductSpec[] = [
  // Bot 1 (Front) → canal 2
  {
    flow: "FRONT",
    name: "7 Dias fazendo Você Gozar 😈",
    priceCents: 1990,
    durationDays: 7,
    billingType: "subscription",
    billingCycle: "weekly",
    channelKey: "canal2",
    deliveryMessage:
      "🎉 Parabéns pela compra agora voce esta um passo de ficar mais PERTINHO DE MIM👀!\n\nVocê está um passo de ter acesso ao seu grupo com todos os conteúdos.\nMas antes para tua privacidade clique no link abaixo para ter acesso ao grupo",
  },
  {
    flow: "FRONT",
    name: "PLANO MENSAL + BÔNUS 🎁",
    priceCents: 3480,
    durationDays: 30,
    billingType: "subscription",
    billingCycle: "monthly",
    channelKey: "canal2",
  },
  {
    flow: "FRONT",
    name: "CONTEÚDOS  EXCLUSIVO 🔥",
    priceCents: 6490,
    durationDays: 365,
    billingType: "subscription",
    billingCycle: "yearly",
    channelKey: "canal2",
  },
  // Bot 2 (VIP) → canal 3
  {
    flow: "VIP",
    name: "🔥 ENTRAR NO VIP – R$ 15,90",
    priceCents: 1590,
    durationDays: 7,
    billingType: "one_time",
    channelKey: "canal3",
  },
  {
    flow: "VIP",
    name: "🔥 ENTRAR NO VIP – R$ 25,90",
    priceCents: 2590,
    durationDays: 7,
    billingType: "one_time",
    channelKey: "canal3",
  },
  {
    flow: "VIP",
    name: "QUERO VER COMPLETO 🔥 [VIP]",
    priceCents: 1590,
    durationDays: 7,
    billingType: "subscription",
    billingCycle: "weekly",
    channelKey: "canal3",
  },
  {
    flow: "VIP",
    name: "SECRETS VIP  🔞🔥",
    priceCents: 2590,
    durationDays: 7,
    billingType: "subscription",
    billingCycle: "weekly",
    channelKey: "canal3",
  },
  // Bot 3 (Close) → canal 4
  {
    flow: "CLOSE",
    name: "🔥 ENTRAR NO VIP – R$ 15,90 [CLOSE]",
    priceCents: 1590,
    durationDays: 7,
    billingType: "one_time",
    channelKey: "canal4",
  },
  {
    flow: "CLOSE",
    name: "🔥 ENTRAR NO VIP – R$ 25,90 [CLOSE]",
    priceCents: 2590,
    durationDays: 7,
    billingType: "one_time",
    channelKey: "canal4",
  },
  {
    flow: "CLOSE",
    name: "QUERO VER COMPLETO 🔥 [CLOSE]",
    priceCents: 3990,
    durationDays: 7,
    billingType: "subscription",
    billingCycle: "weekly",
    channelKey: "canal4",
  },
  {
    flow: "CLOSE",
    name: "SECRETS EXCLUSIVO 🔥",
    priceCents: 4980,
    durationDays: 7,
    billingType: "subscription",
    billingCycle: "weekly",
    channelKey: "canal4",
  },
];

async function upsertChannel(
  botId: string,
  key: keyof typeof CHANNELS,
): Promise<string> {
  const spec = CHANNELS[key];
  const existing = await prisma.channel.findFirst({
    where: {
      botId,
      OR: [{ chatId: spec.chatId }, { title: spec.title }],
    },
  });
  if (existing) {
    const updated = await prisma.channel.update({
      where: { id: existing.id },
      data: {
        chatId: spec.chatId,
        title: spec.title,
        type: spec.type,
        isActive: true,
      },
    });
    return updated.id;
  }
  const created = await prisma.channel.create({
    data: {
      botId,
      chatId: spec.chatId,
      title: spec.title,
      type: spec.type,
      isActive: true,
    },
  });
  return created.id;
}

async function main() {
  const bot = await prisma.bot.findFirst({ where: { isActive: true } });
  if (!bot) throw new Error("Nenhum bot ativo");

  const channelIds: Record<string, string> = {};
  for (const key of Object.keys(CHANNELS) as (keyof typeof CHANNELS)[]) {
    channelIds[key] = await upsertChannel(bot.id, key);
  }

  // desativa planos Syntrex antigos colados no canal de prévias / nomes genéricos
  await prisma.plan.updateMany({
    where: {
      botId: bot.id,
      isActive: true,
      OR: [
        { channelId: channelIds.previas },
        {
          name: {
            in: [
              "7 Dias fazendo Você Gozar 😈",
              "PLANO MENSAL + BÔNUS 🎁",
              "CONTEÚDOS  EXCLUSIVO 🔥",
              "🔥 ENTRAR NO VIP – R$ 15,90",
              "🔥 ENTRAR NO VIP – R$ 25,90",
              "QUERO VER COMPLETO 🔥",
              "SECRETS VIP  🔞🔥",
              "SECRETS EXCLUSIVO 🔥",
            ],
          },
        },
      ],
    },
    data: { isActive: false },
  });

  const results: Array<Record<string, unknown>> = [];

  for (const p of PRODUCTS) {
    const channelId = channelIds[p.channelKey];
    let plan = await prisma.plan.findFirst({
      where: { botId: bot.id, name: p.name },
    });

    const data = {
      botId: bot.id,
      name: p.name,
      priceCents: p.priceCents,
      durationDays: p.durationDays,
      billingType: p.billingType,
      billingCycle: p.billingCycle || null,
      deliveryType: "channel",
      accessMethod: "invite_link",
      channelId,
      deliveryMessage: p.deliveryMessage || null,
      isActive: true,
    };

    if (plan) {
      plan = await prisma.plan.update({ where: { id: plan.id }, data });
    } else {
      plan = await prisma.plan.create({ data });
    }

    plan = await prisma.plan.update({
      where: { id: plan.id },
      data: { amplopayExternalId: plan.amplopayExternalId || plan.id },
    });

    const sync = await syncPlanToAmploPay({
      planId: plan.id,
      name: plan.name,
      priceCents: plan.priceCents,
    });

    if (sync.ok) {
      plan = await prisma.plan.update({
        where: { id: plan.id },
        data: {
          amplopayCheckoutUrl: sync.checkoutUrl || null,
          amplopaySyncedAt: new Date(),
        },
      });
    }

    results.push({
      flow: p.flow,
      name: plan.name,
      priceCents: plan.priceCents,
      channel: CHANNELS[p.channelKey].title,
      channelChatId: CHANNELS[p.channelKey].chatId,
      amplopay: sync.ok
        ? { ok: true, checkoutUrl: sync.checkoutUrl }
        : { ok: false, skipped: sync.skipped, error: sync.error },
    });
  }

  // bump do Front
  await prisma.offer.upsert({
    where: { id: `bump-${bot.id}` },
    update: {
      name: "Promoção",
      priceCents: 890,
      message: "Quer adicionar Promoção por +R$ 8,90?",
      isActive: true,
      type: "order_bump",
      stage: "initial",
    },
    create: {
      id: `bump-${bot.id}`,
      botId: bot.id,
      type: "order_bump",
      stage: "initial",
      name: "Promoção",
      priceCents: 890,
      message: "Quer adicionar Promoção por +R$ 8,90?",
      isActive: true,
    },
  });

  console.log(
    JSON.stringify(
      {
        bot: { id: bot.id, username: bot.username },
        channels: channelIds,
        products: results,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

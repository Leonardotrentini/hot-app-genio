import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = "https://t.me/+UyeIh7CYNC9hOTNh";

async function main() {
  const bot = await prisma.bot.findFirst({ where: { username: "tayna_monteiro_bot" } });
  if (!bot) throw new Error("bot tayna não encontrado");

  await prisma.bot.update({
    where: { id: bot.id },
    data: {
      name: "bot tayna",
      startMessage:
        "Olá! Bem-vinda às <b>Prévias</b> 🔥\n\nToque em <b>Ver planos</b> para liberar o acesso ao canal.",
      ctaText: "Ver planos",
      ctaEnabled: true,
    },
  });

  const channel = await prisma.channel.upsert({
    where: {
      botId_chatId: { botId: bot.id, chatId: "pending:+UyeIh7CYNC9hOTNh" },
    },
    update: {
      title: "previas - teste",
      inviteLink: INVITE,
      isActive: true,
      type: "channel",
    },
    create: {
      botId: bot.id,
      chatId: "pending:+UyeIh7CYNC9hOTNh",
      title: "previas - teste",
      inviteLink: INVITE,
      type: "channel",
    },
  });

  // desativa planos smoke / genéricos
  await prisma.plan.updateMany({
    where: {
      OR: [{ name: { startsWith: "Smoke" } }, { botId: null }],
    },
    data: { isActive: false },
  });

  await prisma.plan.updateMany({
    where: { botId: bot.id, name: { startsWith: "Smoke" } },
    data: { isActive: false },
  });

  const desired = [
    { name: "Prévias 7 dias", priceCents: 1990, durationDays: 7 },
    { name: "Prévias 30 dias", priceCents: 4990, durationDays: 30 },
    { name: "Prévias Vitalício", priceCents: 14990, durationDays: 3650 },
  ];

  const created = [];
  for (const d of desired) {
    const existing = await prisma.plan.findFirst({
      where: { botId: bot.id, name: d.name },
    });
    const plan = existing
      ? await prisma.plan.update({
          where: { id: existing.id },
          data: {
            ...d,
            isActive: true,
            channelId: channel.id,
            deliveryType: "channel",
            accessMethod: "invite_link",
            billingType: "one_time",
          },
        })
      : await prisma.plan.create({
          data: {
            botId: bot.id,
            channelId: channel.id,
            ...d,
            billingType: "one_time",
            deliveryType: "channel",
            accessMethod: "invite_link",
            isActive: true,
          },
        });
    created.push({ id: plan.id, name: plan.name, priceCents: plan.priceCents });
  }

  console.log(
    JSON.stringify(
      {
        bot: bot.username,
        channel: {
          id: channel.id,
          title: channel.title,
          chatId: channel.chatId,
          inviteLink: channel.inviteLink,
          pending: channel.chatId.startsWith("pending:"),
        },
        plans: created,
        next: channel.chatId.startsWith("pending:")
          ? [
              "Adicione @tayna_monteiro_bot como ADMIN no canal previas - teste",
              "No canal, envie: /vincular",
              "No bot, /start de novo → deve mostrar só planos Prévias",
            ]
          : ["Canal já vinculado. Teste /start no bot."],
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

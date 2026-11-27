import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = "https://t.me/+UyeIh7CYNC9hOTNh";

async function main() {
  const tayna = await prisma.bot.findFirst({
    where: { username: "tayna_monteiro_bot" },
  });
  if (!tayna) throw new Error("bot tayna não encontrado");

  const channel = await prisma.channel.upsert({
    where: {
      botId_chatId: { botId: tayna.id, chatId: "pending:+UyeIh7CYNC9hOTNh" },
    },
    update: {
      title: "previas - teste",
      inviteLink: INVITE,
      isActive: true,
      type: "channel",
    },
    create: {
      botId: tayna.id,
      chatId: "pending:+UyeIh7CYNC9hOTNh",
      title: "previas - teste",
      inviteLink: INVITE,
      type: "channel",
    },
  });

  // remove canal previas antigo nos smoke bots
  await prisma.channel.deleteMany({
    where: {
      inviteLink: INVITE,
      botId: { not: tayna.id },
    },
  });

  await prisma.plan.updateMany({
    where: { name: { startsWith: "Smoke Plano" } },
    data: {
      botId: tayna.id,
      channelId: channel.id,
      deliveryType: "channel",
      accessMethod: "invite_link",
    },
  });

  // pausa e limpa smoke (orders bloqueiam delete em cascade via Plan)
  const smoke = await prisma.bot.findMany({ where: { username: "smoke_local_bot" } });
  for (const s of smoke) {
    await prisma.order.deleteMany({ where: { botId: s.id } });
    await prisma.bot.delete({ where: { id: s.id } });
  }

  console.log(
    JSON.stringify(
      {
        bot: { id: tayna.id, username: tayna.username },
        channel: {
          id: channel.id,
          title: channel.title,
          chatId: channel.chatId,
          inviteLink: channel.inviteLink,
        },
        removedSmokeBots: smoke.length,
        next: [
          "1. Adicione @tayna_monteiro_bot como admin no canal previas - teste",
          "2. Rode: npm run telegram:poll",
          "3. No canal, envie: /vincular",
          "4. Teste /start no privado com o bot",
        ],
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

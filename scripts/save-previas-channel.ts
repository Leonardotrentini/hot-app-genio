import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const INVITE = "https://t.me/+UyeIh7CYNC9hOTNh";
const TITLE = "previas - teste";

async function main() {
  let bot = await prisma.bot.findFirst({ orderBy: { createdAt: "desc" } });
  if (!bot) {
    throw new Error("Nenhum bot no banco. Conecte um bot real ou rode o smoke antes.");
  }

  const chatId = "pending:+UyeIh7CYNC9hOTNh";
  const channel = await prisma.channel.upsert({
    where: { botId_chatId: { botId: bot.id, chatId } },
    update: { title: TITLE, inviteLink: INVITE, isActive: true, type: "channel" },
    create: {
      botId: bot.id,
      chatId,
      title: TITLE,
      inviteLink: INVITE,
      type: "channel",
      isActive: true,
    },
  });

  console.log(
    JSON.stringify(
      {
        channelId: channel.id,
        title: channel.title,
        inviteLink: channel.inviteLink,
        botId: bot.id,
        botName: bot.name,
        note: "Chat ID pendente até /vincular com bot real como admin",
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

import { PrismaClient } from "@prisma/client";
import { decrypt } from "../src/lib/crypto";

const prisma = new PrismaClient();

async function main() {
  const bot = await prisma.bot.findFirst({ where: { isActive: true } });
  if (!bot) throw new Error("no bot");
  const token = decrypt(bot.tokenEnc);

  const updates = await fetch(
    `https://api.telegram.org/bot${token}/getUpdates?limit=100`,
  ).then((r) => r.json());

  const chats = new Map<string, any>();
  for (const u of updates.result || []) {
    for (const key of [
      "message",
      "channel_post",
      "my_chat_member",
      "chat_member",
      "chat_join_request",
    ]) {
      const c = u[key]?.chat;
      if (c && (c.type === "channel" || c.type === "supergroup")) {
        chats.set(String(c.id), {
          id: c.id,
          title: c.title,
          type: c.type,
          username: c.username || null,
        });
      }
    }
  }

  for (const id of ["-1005914009638"]) {
    const r = await fetch(
      `https://api.telegram.org/bot${token}/getChat?chat_id=${id}`,
    ).then((x) => x.json());
    if (r.ok) {
      chats.set(String(r.result.id), {
        id: r.result.id,
        title: r.result.title,
        type: r.result.type,
        username: r.result.username || null,
      });
    }
  }

  const dbChannels = await prisma.channel.findMany({
    orderBy: { createdAt: "asc" },
  });
  const pay = await prisma.paymentSettings.findFirst();

  console.log(
    JSON.stringify(
      {
        bot: { id: bot.id, username: bot.username },
        telegramChats: [...chats.values()],
        dbChannels,
        payment: {
          hasPublic: Boolean(pay?.amplopayPublicKey),
          hasSecret: Boolean(pay?.amplopaySecretEnc),
          mockPayments: pay?.mockPayments ?? null,
        },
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

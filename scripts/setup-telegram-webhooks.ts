import { PrismaClient } from "@prisma/client";
import { decrypt } from "../src/lib/crypto";

const prisma = new PrismaClient();

async function main() {
  const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");
  if (!appUrl.startsWith("https://")) {
    throw new Error("APP_URL precisa ser HTTPS (ex: https://hot-app-genio.vercel.app)");
  }

  const bots = await prisma.bot.findMany({ where: { isActive: true } });
  for (const bot of bots) {
    const token = decrypt(bot.tokenEnc);
    const webhookUrl = `${appUrl}/api/webhooks/telegram/${bot.id}`;
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: bot.webhookSecret,
        allowed_updates: [
          "message",
          "callback_query",
          "my_chat_member",
          "chat_member",
          "message_reaction_count",
          "channel_post",
          "chat_join_request",
        ],
        drop_pending_updates: false,
      }),
    });
    const data = await res.json();
    console.log(bot.username || bot.name, data.ok ? "OK" : data);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

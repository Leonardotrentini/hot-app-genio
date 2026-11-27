import { PrismaClient } from "@prisma/client";
import { createDecipheriv, createHash } from "crypto";

const prisma = new PrismaClient();

function decrypt(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(":");
  const raw = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef";
  const key = createHash("sha256").update(raw).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
}

async function main() {
  const bot = await prisma.bot.findFirst({ where: { username: "tayna_monteiro_bot" } });
  if (!bot) throw new Error("bot não encontrado");
  const channels = await prisma.channel.findMany({ where: { botId: bot.id } });
  const token = decrypt(bot.tokenEnc);

  const updates = await fetch(
    `https://api.telegram.org/bot${token}/getUpdates?limit=20&allowed_updates=${encodeURIComponent(JSON.stringify(["message", "channel_post", "my_chat_member"]))}`,
  ).then((r) => r.json());

  console.log(
    JSON.stringify(
      {
        channels,
        recentUpdates: (updates.result || []).map((u: any) => ({
          update_id: u.update_id,
          keys: Object.keys(u).filter((k) => k !== "update_id"),
          channel_post: u.channel_post
            ? {
                chatId: u.channel_post.chat?.id,
                title: u.channel_post.chat?.title,
                text: u.channel_post.text,
              }
            : undefined,
          my_chat_member: u.my_chat_member
            ? {
                chatId: u.my_chat_member.chat?.id,
                title: u.my_chat_member.chat?.title,
                status: u.my_chat_member.new_chat_member?.status,
              }
            : undefined,
        })),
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

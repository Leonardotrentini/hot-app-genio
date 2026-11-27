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
  const channel = await prisma.channel.findFirst({
    where: {
      title: { contains: "previas" },
      chatId: { startsWith: "-100" },
    },
    include: { bot: true },
    orderBy: { updatedAt: "desc" },
  });
  if (!channel?.bot) throw new Error("Canal previas não encontrado");

  const token = decrypt(channel.bot.tokenEnc);
  const text =
    `🔥 <b>Post de teste HOT Ops</b>\n\n` +
    `Mensagem programada pelo painel.\n` +
    `Canal: <b>${channel.title}</b>\n` +
    `Horário: ${new Date().toLocaleString("pt-BR")}\n\n` +
    `Se você está vendo isso, o bot postou com sucesso ✅`;

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: channel.chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(JSON.stringify(data));

  await prisma.auditLog.create({
    data: {
      botId: channel.botId,
      action: "channel.post",
      meta: JSON.stringify({
        channelId: channel.id,
        chatId: channel.chatId,
        messageId: data.result.message_id,
        source: "scripts/post-channel-test",
      }),
    },
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        channel: channel.title,
        chatId: channel.chatId,
        messageId: data.result.message_id,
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

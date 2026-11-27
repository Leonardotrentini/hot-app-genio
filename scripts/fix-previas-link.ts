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
  const token = decrypt(bot.tokenEnc);

  // Para o poll, busca updates recentes com offset antigo não funciona bem.
  // Usa getChat se já soubermos, senão lista channels do bot no banco.
  let channels = await prisma.channel.findMany({ where: { botId: bot.id } });
  console.log("antes:", channels.map((c) => ({ id: c.id, chatId: c.chatId, title: c.title })));

  // Tenta achar chatId real: canal que não é pending, ou via getUpdates (precisa pausar poll)
  const real = channels.find((c) => !c.chatId.startsWith("pending:"));
  const pending = channels.find((c) => c.chatId.startsWith("pending:"));

  if (real && pending) {
    await prisma.plan.updateMany({ where: { channelId: pending.id }, data: { channelId: real.id } });
    await prisma.channel.update({
      where: { id: real.id },
      data: {
        title: pending.title || real.title,
        inviteLink: pending.inviteLink || real.inviteLink,
        isActive: true,
      },
    });
    await prisma.channel.delete({ where: { id: pending.id } });
  } else if (!real && pending) {
    // força getUpdates uma vez — pode falhar se poll estiver com offset
    const res = await fetch(
      `https://api.telegram.org/bot${token}/getChat?chat_id=@previas`,
    ).catch(() => null);
    // canal privado sem username — tenta últimos channel_posts via getUpdates offset=-20 não existe
    // fallback: pedir chat id; tentar my_chat_member from webhook info pending_update_count
    void res;
  }

  channels = await prisma.channel.findMany({ where: { botId: bot.id } });

  // Se ainda só pending, tenta extrair do getUpdates com timeout 0 e allowed — conflito com poll.
  // Lê chatId de qualquer channel real no banco após merge.
  const linked = channels.find((c) => !c.chatId.startsWith("pending:"));
  if (linked) {
    await prisma.plan.updateMany({
      where: { botId: bot.id, isActive: true },
      data: { channelId: linked.id, deliveryType: "channel", accessMethod: "invite_link" },
    });
    // confirma getChat
    const chat = await fetch(
      `https://api.telegram.org/bot${token}/getChat?chat_id=${linked.chatId}`,
    ).then((r) => r.json());
    console.log(
      JSON.stringify(
        {
          ok: true,
          channel: linked,
          telegram: chat,
          tip: "Canal vinculado. Envie /start no bot para testar.",
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    JSON.stringify(
      {
        ok: false,
        channels,
        tip: "Envie /vincular de novo no canal (o bug do vínculo já foi corrigido).",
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

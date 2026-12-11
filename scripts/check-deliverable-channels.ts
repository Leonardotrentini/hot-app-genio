import { PrismaClient } from "@prisma/client";
import { decrypt } from "../src/lib/crypto";

const prisma = new PrismaClient();
const ids = [
  "-1003869333546",
  "-1004314838843",
  "-1004469932342",
  "-1004417552824",
  "-1005914009638",
];

async function main() {
  const bot = await prisma.bot.findFirst({ where: { isActive: true } });
  if (!bot) throw new Error("no bot");
  const token = decrypt(bot.tokenEnc);
  const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json());
  const myId = me.result?.id;

  for (const id of ids) {
    const chat = await fetch(`https://api.telegram.org/bot${token}/getChat?chat_id=${id}`).then((r) =>
      r.json(),
    );
    const member = myId
      ? await fetch(
          `https://api.telegram.org/bot${token}/getChatMember?chat_id=${id}&user_id=${myId}`,
        ).then((r) => r.json())
      : { ok: false };
    console.log(
      JSON.stringify({
        id,
        chatOk: chat.ok,
        title: chat.result?.title,
        type: chat.result?.type,
        chatErr: chat.description,
        memberOk: member.ok,
        status: member.result?.status,
        memberErr: member.description,
      }),
    );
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

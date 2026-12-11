/**
 * Polling local do Telegram (sem webhook/HTTPS).
 * Uso: npm run telegram:poll
 */
import { PrismaClient } from "@prisma/client";
import { createDecipheriv, createHash } from "crypto";

const prisma = new PrismaClient();
const OFFSETS = new Map<string, number>();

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

async function getUpdates(token: string, offset?: number) {
  const url = new URL(`https://api.telegram.org/bot${token}/getUpdates`);
  url.searchParams.set("timeout", "25");
  url.searchParams.set(
    "allowed_updates",
    JSON.stringify([
      "message",
      "channel_post",
      "callback_query",
      "chat_join_request",
      "my_chat_member",
    ]),
  );
  if (offset) url.searchParams.set("offset", String(offset));
  const res = await fetch(url.toString());
  const data = await res.json();
  if (!data.ok) throw new Error(JSON.stringify(data));
  return data.result as Array<{ update_id: number } & Record<string, unknown>>;
}

async function deleteWebhook(token: string) {
  await fetch(`https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`);
}

async function handleUpdate(botId: string, update: Record<string, unknown>) {
  // Import dinâmico do motor do funil (mesmo código do webhook)
  const { handleBotUpdate } = await import("../src/lib/funnel");
  await handleBotUpdate(botId, update);
}

async function pollBot(bot: { id: string; name: string; tokenEnc: string; username: string | null }) {
  const token = decrypt(bot.tokenEnc);
  const offset = OFFSETS.get(bot.id);
  const updates = await getUpdates(token, offset);
  for (const u of updates) {
    OFFSETS.set(bot.id, u.update_id + 1);
    try {
      await handleUpdate(bot.id, u);
      const kind = u.message ? "message" : u.callback_query ? "callback" : "update";
      console.log(`[${bot.username || bot.name}] ${kind} #${u.update_id}`);
    } catch (e) {
      console.error(`[${bot.username || bot.name}] erro:`, e);
    }
  }
}

async function main() {
  const bots = await prisma.bot.findMany({
    where: { isActive: true, NOT: { username: "smoke_local_bot" } },
  });
  if (bots.length === 0) {
    console.error("Nenhum bot ativo (não-smoke) encontrado.");
    process.exit(1);
  }

  for (const bot of bots) {
    try {
      await deleteWebhook(decrypt(bot.tokenEnc));
      console.log(`Polling: @${bot.username || bot.name} (${bot.id})`);
    } catch (e) {
      console.warn(`Falha ao limpar webhook de ${bot.name}:`, e);
    }
  }

  console.log("Aguardando updates... (Ctrl+C para parar)");
  let ticks = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    await Promise.all(
      bots.map(async (bot) => {
        try {
          await pollBot(bot);
        } catch (e) {
          console.error(`poll ${bot.username}:`, e instanceof Error ? e.message : e);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }),
    );

    ticks += 1;
    // a cada ~ciclo, processa cadência/posts (local sem Vercel cron)
    if (ticks % 2 === 0) {
      try {
        const { processDueFollowUps } = await import("../src/lib/followups");
        const { processDueChannelPosts } = await import("../src/lib/channel-posts");
        const { processDueMailings } = await import("../src/lib/mailings");
        const { expirePendingOrdersAndDownsell } = await import("../src/lib/funnel");
        const { expireDueMemberships } = await import("../src/lib/memberships");
        const [f, p, o, m, mail] = await Promise.all([
          processDueFollowUps(),
          processDueChannelPosts(),
          expirePendingOrdersAndDownsell(),
          expireDueMemberships(),
          processDueMailings(),
        ]);
        if (f.sent || p.sent || o.expired || m.processed || mail.sent) {
          console.log("jobs:", { followUps: f, posts: p, orders: o, memberships: m, mailings: mail });
        }
      } catch (e) {
        console.warn("jobs locais:", e instanceof Error ? e.message : e);
      }
    }
  }
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});

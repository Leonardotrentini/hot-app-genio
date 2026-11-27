import { PrismaClient } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();

function encrypt(plain: string) {
  const raw = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef";
  const key = createHash("sha256").update(raw).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

function decrypt(payload: string) {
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

async function dedupeMemberships() {
  const all = await prisma.membership.findMany({ orderBy: { createdAt: "asc" } });
  const seen = new Set<string>();
  let removed = 0;
  for (const m of all) {
    const key = `${m.botId}:${m.channelId}:${m.telegramUserId}`;
    if (seen.has(key)) {
      await prisma.membership.delete({ where: { id: m.id } });
      removed += 1;
    } else {
      seen.add(key);
    }
  }
  return removed;
}

async function main() {
  const removed = await dedupeMemberships();

  // garante payment settings
  if (process.env.AMPLOPAY_PUBLIC_KEY && process.env.AMPLOPAY_SECRET_KEY) {
    await prisma.paymentSettings.upsert({
      where: { id: "default" },
      update: {
        amplopayPublicKey: process.env.AMPLOPAY_PUBLIC_KEY,
        amplopaySecretEnc: encrypt(process.env.AMPLOPAY_SECRET_KEY),
        mockPayments: false,
      },
      create: {
        id: "default",
        amplopayPublicKey: process.env.AMPLOPAY_PUBLIC_KEY,
        amplopaySecretEnc: encrypt(process.env.AMPLOPAY_SECRET_KEY),
        mockPayments: false,
      },
    });
  }

  const bot = await prisma.bot.findFirst({ where: { username: "tayna_monteiro_bot" } });
  const channel = await prisma.channel.findFirst({
    where: { chatId: { startsWith: "-100" }, title: { contains: "previas" } },
  });

  if (bot) {
    await prisma.offer.upsert({
      where: { id: "downsell-tayna-default" },
      update: {
        botId: bot.id,
        type: "downsell",
        stage: "downsell",
        name: "Downsell Prévias 15%",
        message: "😉 Ainda dá tempo! Promo 15% para liberar as prévias agora:",
        discountPct: 15,
        isActive: true,
      },
      create: {
        id: "downsell-tayna-default",
        botId: bot.id,
        type: "downsell",
        stage: "downsell",
        name: "Downsell Prévias 15%",
        message: "😉 Ainda dá tempo! Promo 15% para liberar as prévias agora:",
        discountPct: 15,
        isActive: true,
      },
    });

    await prisma.offer.upsert({
      where: { id: "bump-tayna-default" },
      update: {
        botId: bot.id,
        type: "order_bump",
        stage: "initial",
        name: "Bump + Conteúdo extra",
        message: "Quer adicionar conteúdo extra por só +R$ 9,90?",
        priceCents: 990,
        isActive: true,
      },
      create: {
        id: "bump-tayna-default",
        botId: bot.id,
        type: "order_bump",
        stage: "initial",
        name: "Bump + Conteúdo extra",
        message: "Quer adicionar conteúdo extra por só +R$ 9,90?",
        priceCents: 990,
        isActive: true,
      },
    });
  }

  // sync planos ativos
  const { syncPlanToAmploPay } = await import("../src/lib/amplopay");
  const plans = await prisma.plan.findMany({
    where: { isActive: true, botId: bot?.id || undefined },
  });
  const syncResults = [];
  for (const plan of plans) {
    await prisma.plan.update({
      where: { id: plan.id },
      data: { amplopayExternalId: plan.amplopayExternalId || plan.id },
    });
    const sync = await syncPlanToAmploPay({
      planId: plan.id,
      name: plan.name,
      priceCents: plan.priceCents,
    });
    if (sync.ok) {
      await prisma.plan.update({
        where: { id: plan.id },
        data: {
          amplopayCheckoutUrl: sync.checkoutUrl || null,
          amplopaySyncedAt: new Date(),
        },
      });
    }
    syncResults.push({ plan: plan.name, sync });
  }

  // PIX smoke R$2,50
  const { createPixCharge } = await import("../src/lib/amplopay");
  let pixTest: any = null;
  try {
    const charge = await createPixCharge({
      amountCents: 250,
      description: "MVP Teste PIX Prévias",
      productId: plans[0]?.id || "mvp-test",
      customerName: "MVP Tester",
      customerEmail: "mvp@hotops.local",
      callbackUrl: `${process.env.APP_URL || "http://localhost:3000"}/api/webhooks/amplopay`,
    });
    pixTest = {
      ok: true,
      id: charge.id,
      identifier: charge.identifier,
      mock: charge.mock,
      hasCode: Boolean(charge.copyPaste),
      preview: charge.copyPaste.slice(0, 48),
    };
  } catch (e) {
    pixTest = { ok: false, error: e instanceof Error ? e.message.slice(0, 240) : String(e) };
  }

  // post programado curto
  let postTest: any = null;
  if (bot && channel) {
    const post = await prisma.channelPost.create({
      data: {
        botId: bot.id,
        channelId: channel.id,
        message: `✅ MVP check ${new Date().toLocaleTimeString("pt-BR")} — prévia programada OK`,
        mediaType: "none",
        status: "scheduled",
        scheduledAt: new Date(),
      },
    });
    try {
      const { publishChannelPost } = await import("../src/lib/channel-posts");
      await publishChannelPost(post.id);
      postTest = { ok: true, postId: post.id };
    } catch (e) {
      postTest = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  console.log(
    JSON.stringify(
      {
        dedupedMemberships: removed,
        bot: bot?.username,
        channel: channel?.chatId,
        offers: ["downsell 15%", "bump +9,90"],
        syncResults,
        pixTest,
        postTest,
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

import { PrismaClient } from "@prisma/client";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();
const AMPLOPAY_BASE = "https://app.amplopay.com/api/v1";

function keyBytes() {
  const raw = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef";
  return createHash("sha256").update(raw).digest();
}

function encrypt(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

async function pixWithRetry(amountBrl: number) {
  const publicKey = process.env.AMPLOPAY_PUBLIC_KEY!;
  const secretKey = process.env.AMPLOPAY_SECRET_KEY!;
  const identifier = `hot_${Date.now()}`;
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "HOTOps/1.0",
    "x-public-key": publicKey,
    "x-secret-key": secretKey,
  };
  const body = {
    identifier,
    amount: amountBrl,
    client: {
      name: "Cliente Smoke",
      email: "smoke@hotops.local",
      phone: process.env.AMPLOPAY_DEFAULT_PHONE || "(11) 99999-9999",
      document: process.env.AMPLOPAY_DEFAULT_DOCUMENT || "529.982.247-25",
    },
    products: [{ id: identifier, name: "Smoke Plano HOT", quantity: 1, price: amountBrl }],
    callbackUrl: `${process.env.APP_URL || "http://localhost:3000"}/api/webhooks/amplopay`,
  };

  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(`${AMPLOPAY_BASE}/gateway/pix/receive`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (res.ok) return JSON.parse(text);
    console.warn(`tentativa ${attempt}: HTTP ${res.status}`);
    if (res.status !== 403) throw new Error(text);
    await new Promise((r) => setTimeout(r, attempt * 8000));
  }
  throw new Error("AmploPay bloqueou após 5 tentativas (Cloudflare 403)");
}

async function main() {
  await prisma.paymentSettings.upsert({
    where: { id: "default" },
    update: {
      amplopayPublicKey: process.env.AMPLOPAY_PUBLIC_KEY!,
      amplopaySecretEnc: encrypt(process.env.AMPLOPAY_SECRET_KEY!),
      mockPayments: false,
    },
    create: {
      id: "default",
      amplopayPublicKey: process.env.AMPLOPAY_PUBLIC_KEY!,
      amplopaySecretEnc: encrypt(process.env.AMPLOPAY_SECRET_KEY!),
      mockPayments: false,
    },
  });

  const bot = await prisma.bot.findFirst({ orderBy: { createdAt: "desc" } });
  const plan = await prisma.plan.findFirst({ orderBy: { createdAt: "desc" } });
  if (!bot || !plan) throw new Error("Crie bot e plano antes");

  const pix = await pixWithRetry(2.5);
  const order = await prisma.order.create({
    data: {
      botId: bot.id,
      planId: plan.id,
      telegramUserId: "999000111",
      telegramUsername: "smoke_tester",
      amountCents: 250,
      type: "principal",
      status: "pending",
      provider: "amplopay",
      amplopayId: pix.transactionId,
      pixCopyPaste: pix.pix?.code || null,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    },
  });

  console.log(
    JSON.stringify(
      {
        orderId: order.id,
        transactionId: pix.transactionId,
        status: pix.status,
        orderUrl: pix.order?.url,
        pixCode: pix.pix?.code,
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

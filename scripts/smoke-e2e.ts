import { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();
const BASE = process.env.APP_URL || "http://localhost:3000";

function encrypt(plain: string): string {
  const raw = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef";
  const key = createHash("sha256").update(raw).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

async function login(): Promise<string> {
  const email = process.env.ADMIN_EMAIL || "admin@local.dev";
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new Error("Defina ADMIN_PASSWORD no .env");
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Login falhou: ${res.status} ${await res.text()}`);
  const setCookie = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const joined = setCookie.join("; ") || res.headers.get("set-cookie") || "";
  const match = joined.match(/fh_session=[^;]+/);
  if (!match) throw new Error(`Cookie fh_session não recebido: ${joined.slice(0, 200)}`);
  return match[0];
}

async function api(cookie: string, path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json };
}

async function main() {
  const report: Record<string, unknown> = {};
  console.log("== HOT Ops smoke E2E ==");

  // garante chaves + mock off
  const publicKey = process.env.AMPLOPAY_PUBLIC_KEY?.trim();
  const secretKey = process.env.AMPLOPAY_SECRET_KEY?.trim();
  if (publicKey && secretKey) {
    await prisma.paymentSettings.upsert({
      where: { id: "default" },
      update: {
        amplopayPublicKey: publicKey,
        amplopaySecretEnc: encrypt(secretKey),
        mockPayments: false,
      },
      create: {
        id: "default",
        amplopayPublicKey: publicKey,
        amplopaySecretEnc: encrypt(secretKey),
        mockPayments: false,
      },
    });
  }

  const cookie = await login();
  report.login = "ok";

  // 1) Produto
  const planRes = await api(cookie, "/api/plans", {
    method: "POST",
    body: JSON.stringify({
      name: `Smoke Plano ${new Date().toISOString().slice(11, 19)}`,
      priceCents: 200,
      billingType: "one_time",
      durationDays: 7,
      deliveryType: "message",
      deliveryMessage: "Acesso smoke liberado ✅",
      isActive: true,
    }),
  });
  if (!planRes.ok) throw new Error(`Criar plano: ${planRes.status} ${JSON.stringify(planRes.json)}`);
  const plan = planRes.json;
  report.plan = { id: plan.id, name: plan.name, priceCents: plan.priceCents };
  console.log("Plano:", plan.id, plan.name);

  // 2) PIX via API do app (createPixCharge)
  const pixRes = await api(cookie, "/api/payments/test-charge", {
    method: "POST",
    body: JSON.stringify({ amountCents: plan.priceCents, planName: plan.name }),
  });
  report.pix = pixRes.json;
  if (!pixRes.ok || !pixRes.json?.ok) {
    console.warn("PIX real falhou — seguindo com mock local para bot/canal/pedido");
  } else {
    console.log("PIX OK:", pixRes.json.charge?.id, "mock?", pixRes.json.charge?.mock);
  }

  // 3) Bot
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  let botId = "";
  if (botToken) {
    const botRes = await api(cookie, "/api/bots", {
      method: "POST",
      body: JSON.stringify({
        name: "Smoke Bot HOT",
        token: botToken,
        startMessage: "Smoke bot ativo. Toque em Ver planos.",
      }),
    });
    if (!botRes.ok) throw new Error(`Criar bot: ${botRes.status} ${JSON.stringify(botRes.json)}`);
    botId = botRes.json.id;
    report.bot = { id: botId, username: botRes.json.username, note: botRes.json.note, real: true };
    console.log("Bot real:", botId, botRes.json.username);
  } else {
    const bot = await prisma.bot.create({
      data: {
        name: "Smoke Bot Local",
        tokenEnc: encrypt(`0000000000:SMOKE_${randomBytes(16).toString("hex")}`),
        telegramId: "0",
        username: "smoke_local_bot",
        webhookSecret: randomBytes(12).toString("hex"),
        startMessage: "Bot local de smoke (sem Telegram real).",
      },
    });
    botId = bot.id;
    report.bot = {
      id: bot.id,
      username: bot.username,
      real: false,
      note: "Sem TELEGRAM_BOT_TOKEN no .env — bot só no banco. Cole o token do @BotFather para testar Telegram de verdade.",
    };
    console.log("Bot local:", bot.id);
  }

  // 4) Canal
  const channelChatId = process.env.TELEGRAM_CHANNEL_ID?.trim();
  let channelId = "";
  if (botToken && channelChatId) {
    const chRes = await api(cookie, "/api/channels", {
      method: "POST",
      body: JSON.stringify({ botId, chatId: channelChatId, title: "Smoke Channel" }),
    });
    if (!chRes.ok) throw new Error(`Canal: ${chRes.status} ${JSON.stringify(chRes.json)}`);
    channelId = chRes.json.id;
    report.channel = { id: channelId, chatId: chRes.json.chatId, title: chRes.json.title, real: true };
  } else {
    const ch = await prisma.channel.create({
      data: {
        botId,
        chatId: channelChatId || `-100${Date.now().toString().slice(-10)}`,
        title: "Canal Smoke Local",
        type: "channel",
      },
    });
    channelId = ch.id;
    report.channel = {
      id: ch.id,
      chatId: ch.chatId,
      title: ch.title,
      real: Boolean(channelChatId),
      note: channelChatId
        ? "Canal salvo no banco (bot sem token real — getChat não rodou)"
        : "Defina TELEGRAM_CHANNEL_ID (-100...) + TELEGRAM_BOT_TOKEN para vincular canal real",
    };
    console.log("Canal:", ch.id, ch.chatId);
  }

  await prisma.plan.update({
    where: { id: plan.id },
    data: {
      botId,
      channelId,
      deliveryType: "message",
      deliveryMessage: "Acesso smoke liberado ✅",
    },
  });

  const charge = pixRes.json?.charge;
  const order = await prisma.order.create({
    data: {
      botId,
      planId: plan.id,
      telegramUserId: "999000111",
      telegramUsername: "smoke_tester",
      amountCents: plan.priceCents,
      type: "principal",
      status: "pending",
      provider: charge && !charge.mock ? "amplopay" : charge?.mock ? "mock" : "amplopay",
      amplopayId: charge?.id || `pending_${Date.now()}`,
      pixCopyPaste: charge?.hasCopyPaste ? "ver painel/transações" : null,
      expiresAt: charge?.expiresAt ? new Date(charge.expiresAt) : new Date(Date.now() + 30 * 60 * 1000),
    },
  });
  report.order = { id: order.id, status: order.status, provider: order.provider, amplopayId: order.amplopayId };
  console.log("Order:", order.id);

  const lists = {
    bots: await api(cookie, "/api/bots"),
    channels: await api(cookie, "/api/channels"),
    plans: await api(cookie, "/api/plans"),
    orders: await api(cookie, "/api/orders"),
    payments: await api(cookie, "/api/payments"),
  };
  report.lists = {
    bots: lists.bots.ok ? lists.bots.json.length : lists.bots.status,
    channels: lists.channels.ok ? lists.channels.json.length : lists.channels.status,
    plans: lists.plans.ok ? lists.plans.json.length : lists.plans.status,
    ordersOk: lists.orders.ok,
    amplopayConfigured: lists.payments.json?.amplopayConfigured,
    mockPayments: lists.payments.json?.mockPayments,
  };

  console.log("\n== RESULTADO ==");
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((e) => {
    console.error("SMOKE FAIL:", e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

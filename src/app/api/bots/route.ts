import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq, SEM_MODELO } from "@/lib/modelos";
import { encrypt, randomSecret } from "@/lib/crypto";
import { setBotWebhook, validateBotToken } from "@/lib/telegram";

const createSchema = z.object({
  name: z.string().min(1),
  token: z.string().min(20),
  startMessage: z.string().optional(),
});

export async function GET(req?: Request) {
  const bots = await prisma.bot.findMany({
    where: botWhere(modeloDaReq(req)),
    orderBy: { createdAt: "desc" },
    include: {
      modelo: { select: { id: true, nome: true, cor: true } },
      _count: { select: { channels: true, memberships: true, automations: true, flowSteps: true } },
    },
  });
  return NextResponse.json(
    bots.map((b) => ({
      id: b.id,
      name: b.name,
      username: b.username,
      telegramId: b.telegramId,
      isActive: b.isActive,
      startMessage: b.startMessage,
      channels: b._count.channels,
      memberships: b._count.memberships,
      automations: b._count.automations,
      /** etapas do fluxo (flow_steps — mesma fonte do MCP e do editor) */
      flowSteps: b._count.flowSteps,
      createdAt: b.createdAt,
      modeloId: b.modeloId,
      modelo: b.modelo,
    })),
  );
}

export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  let me;
  try {
    me = await validateBotToken(parsed.data.token);
  } catch {
    return NextResponse.json({ error: "Token do Telegram inválido" }, { status: 400 });
  }

  // com uma modelo escolhida no seletor, o bot novo já entra nela (senão some da lista filtrada)
  const modeloSel = modeloDaReq(req);
  const modelo =
    modeloSel && modeloSel !== SEM_MODELO
      ? await prisma.modelo.findUnique({ where: { id: modeloSel }, select: { id: true } }).catch(() => null)
      : null;

  const webhookSecret = randomSecret();
  const bot = await prisma.bot.create({
    data: {
      name: parsed.data.name,
      tokenEnc: encrypt(parsed.data.token),
      telegramId: String(me.id),
      username: me.username || null,
      webhookSecret,
      startMessage: parsed.data.startMessage,
      modeloId: modelo?.id ?? null,
    },
  });

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const webhookUrl = `${appUrl}/api/webhooks/telegram/${bot.id}`;

  try {
    if (!appUrl.includes("localhost")) {
      await setBotWebhook(bot.tokenEnc, webhookUrl, webhookSecret);
    }
  } catch (e) {
    // local sem HTTPS público: ok sem webhook
    console.warn("Webhook não registrado (esperado em localhost):", e);
  }

  await prisma.auditLog.create({
    data: {
      botId: bot.id,
      action: "bot.created",
      meta: JSON.stringify({ username: bot.username }),
    },
  });

  return NextResponse.json({
    id: bot.id,
    name: bot.name,
    username: bot.username,
    webhookUrl,
    note: appUrl.includes("localhost")
      ? "Em localhost o webhook Telegram só funciona com túnel (ngrok/cloudflare)."
      : "Webhook registrado.",
  });
}

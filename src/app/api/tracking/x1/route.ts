import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { refreshWebhookUpdates, validateBotToken } from "@/lib/telegram";
import { decrypt } from "@/lib/crypto";
import { normUsername } from "@/lib/x1";

/** Contas de x1 e as últimas conversas (com PIX/vendas). */
export async function GET() {
  const desde = new Date(Date.now() - 7 * 86400_000);
  const [contas, conversas, conversas7d] = await Promise.all([
    prisma.x1Account.findMany({ orderBy: { createdAt: "asc" }, include: { _count: { select: { conversas: true } } } }),
    prisma.x1Conversa.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: { vendas: { orderBy: { createdAt: "desc" } }, account: { select: { nome: true } } },
    }),
    prisma.x1Conversa.count({ where: { createdAt: { gte: desde } } }),
  ]);
  return NextResponse.json({
    contas: contas.map(({ businessConnectionId, _count, ...c }) => ({
      ...c,
      conectada: Boolean(businessConnectionId),
      conversas: _count.conversas,
    })),
    conversas,
    conversas7d,
  });
}

const schema = z.object({
  nome: z.string().trim().min(1).max(60),
  username: z
    .string()
    .transform(normUsername)
    .pipe(
      z
        .string()
        .regex(/^[a-z][a-z0-9_]{3,31}$/, "@ inválido")
        .refine((u) => !u.endsWith("bot"), "Esse @ é de um bot. Para levar ao bot, crie o link com o destino “Bot”. Aqui vai só conta pessoal."),
    ),
  botId: z.string().min(1, "Escolha o bot"),
  mensagem: z.string().trim().min(1).max(300).optional(),
});

/** Cadastra a conta e prepara o webhook do bot para receber as mensagens dela. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Dados inválidos" }, { status: 400 });
  const bot = await prisma.bot.findUnique({ where: { id: parsed.data.botId } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 400 });
  const repetida = await prisma.x1Account.findFirst({ where: { botId: bot.id, username: parsed.data.username } });
  if (repetida) return NextResponse.json({ error: "Essa conta já está cadastrada neste bot" }, { status: 400 });

  const conta = await prisma.x1Account.create({ data: parsed.data });
  let aviso: string | null = null;
  try {
    const r = await refreshWebhookUpdates(bot, true);
    const me = await validateBotToken(decrypt(bot.tokenEnc));
    if (r.status === "sem_webhook" || r.status === "url_diferente") {
      aviso = "O webhook deste bot não aponta para o painel, então a conversa não será detectada sozinha.";
    } else if (!me.can_connect_to_business) {
      aviso = "Falta ligar o Secretary Mode (antes Business Mode) deste bot no @BotFather.";
    }
  } catch (e) {
    console.error("[x1] preparar bot", e instanceof Error ? e.message : e);
    aviso = "Não consegui preparar o bot no Telegram. Por enquanto, registre as conversas pelo código.";
  }
  return NextResponse.json({ id: conta.id, aviso }, { status: 201 });
}

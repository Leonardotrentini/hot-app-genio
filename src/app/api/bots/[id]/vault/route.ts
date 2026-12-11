import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { listDetectedChats, setVaultChannel, vaultInfo, verifyAllVaults } from "@/lib/vault";

type Ctx = { params: Promise<{ id: string }> };

/** Cofre atual + chats detectados em que o bot é admin. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id }, select: { username: true, name: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  const [cofre, chats] = await Promise.all([vaultInfo(id), listDetectedChats({ botId: id, apenasAdmin: true })]);
  return NextResponse.json({ bot: { username: bot.username, name: bot.name }, cofre, chats });
}

const putSchema = z
  .object({ chatId: z.string().min(1).optional(), titulo: z.string().min(1).optional() })
  .refine((d) => d.chatId || d.titulo, "Informe chatId ou titulo");

/** Troca o cofre (com validação real: admin, permissões, não é canal de venda, envio + remoção). */
export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe chatId ou titulo" }, { status: 400 });
  try {
    return NextResponse.json(await setVaultChannel({ botId: id, ...parsed.data }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao definir o cofre" }, { status: 400 });
  }
}

/** Verifica agora o cofre deste bot. */
export async function POST(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const report = await verifyAllVaults({ botId: id });
  return NextResponse.json({ ...report, cofre: await vaultInfo(id) });
}

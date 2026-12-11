import { NextResponse } from "next/server";
import { z } from "zod";
import { GrammyError } from "grammy";
import { prisma } from "@/lib/prisma";
import { getBotDisplayName, setBotDisplayName } from "@/lib/telegram";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.union([
  // troca o nome no Telegram e no painel
  z.object({ name: z.string().trim().min(1).max(64) }),
  // só copia para o painel o nome que já está no Telegram
  z.object({ fromTelegram: z.literal(true) }),
]);

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Nome inválido (1 a 64 caracteres)" }, { status: 400 });
  }

  const bot = await prisma.bot.findUnique({ where: { id } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  let name: string;
  try {
    if ("name" in parsed.data) {
      name = parsed.data.name;
      await setBotDisplayName(bot.tokenEnc, name);
    } else {
      name = await getBotDisplayName(bot.tokenEnc);
    }
  } catch (e) {
    const detail =
      e instanceof GrammyError && e.error_code === 429
        ? "O Telegram limita trocas de nome. Tente de novo mais tarde."
        : e instanceof GrammyError
          ? `Telegram: ${e.description}`
          : "Falha ao falar com o Telegram";
    return NextResponse.json({ error: detail }, { status: 502 });
  }

  await prisma.bot.update({ where: { id }, data: { name } });
  return NextResponse.json({ ok: true, name });
}

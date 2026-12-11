import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRecovery, recoveryConfigSchema, saveRecovery } from "@/lib/pix-recovery";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id }, select: { id: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  return NextResponse.json(await getRecovery(id));
}

export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = recoveryConfigSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json(
      { error: `Dados inválidos: ${first?.path.join(".") || ""} ${first?.message || ""}`.trim() },
      { status: 400 },
    );
  }
  for (const s of parsed.data.steps) {
    if (!s.text.trim() && !s.mediaUrl && !s.mediaId && !s.showPlans) {
      return NextResponse.json({ error: "Cada etapa precisa de texto, mídia ou planos" }, { status: 400 });
    }
  }
  const bot = await prisma.bot.findUnique({ where: { id }, select: { id: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  return NextResponse.json(await saveRecovery(id, parsed.data));
}

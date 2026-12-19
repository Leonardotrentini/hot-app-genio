import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { botoesDoStart } from "@/lib/botoes";
import { createSteps, listFlowForEditor } from "@/lib/flow-steps";
import { listMedia } from "@/lib/media/library";

type Ctx = { params: Promise<{ id: string }> };

/** Editor de Cadência: etapas (flow_steps, com rascunho aplicado), planos e mídias prontas da Biblioteca. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const row = await prisma.bot.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      username: true,
      isActive: true,
      startMessage: true,
      startMediaId: true,
      startSpoiler: true,
      startProtegerConteudo: true,
      startApagarAposSegundos: true,
      ctaEnabled: true,
      ctaText: true,
      ctaUrl: true,
      startBotoesJson: true,
      startEfeito: true,
    },
  });
  if (!row) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  const { startBotoesJson, ctaEnabled, ctaText, ctaUrl, ...resto } = row;
  const bot = { ...resto, startBotoes: botoesDoStart({ startBotoesJson, ctaEnabled, ctaText, ctaUrl }) };
  const [flow, plans, midias] = await Promise.all([
    listFlowForEditor(id),
    prisma.plan.findMany({
      where: { botId: id },
      orderBy: { priceCents: "asc" },
      select: { id: true, name: true, priceCents: true, isActive: true },
    }),
    listMedia({ botId: id, status: "ready", limite: 2000 }),
  ]);
  return NextResponse.json({ bot, ...flow, plans, midias });
}

/** Nova etapa criada pelo painel: entra como rascunho (vale depois de Publicar). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  try {
    const [step] = await createSteps(id, [body], { publicar: false });
    return NextResponse.json(step);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Erro" }, { status: 400 });
  }
}

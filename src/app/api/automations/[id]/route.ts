import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    name: z.string().optional(),
    isActive: z.boolean().optional(),
    triggerType: z.string().optional(),
    graphJson: z.string().optional(),
    startMessage: z.string().nullable().optional(),
    ctaText: z.string().nullable().optional(),
  })
  .strict();

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  const item = await prisma.automation.update({ where: { id }, data: parsed.data });

  // sincroniza mensagem/CTA no bot quando a automação estiver ativa
  if (item.isActive && (parsed.data.startMessage || parsed.data.ctaText || parsed.data.isActive)) {
    await prisma.bot.update({
      where: { id: item.botId },
      data: {
        ...(parsed.data.startMessage != null ? { startMessage: parsed.data.startMessage } : {}),
        ...(parsed.data.ctaText != null ? { ctaText: parsed.data.ctaText, ctaEnabled: true } : {}),
        mode: "guided",
        flowGraph: item.graphJson,
      },
    });
  }

  return NextResponse.json(item);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.automation.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    type: z.string().optional(),
    stage: z.string().optional(),
    name: z.string().optional(),
    message: z.string().optional(),
    priceCents: z.number().int().nullable().optional(),
    discountPct: z.number().int().nullable().optional(),
    planIdsJson: z.string().optional(),
    isActive: z.boolean().optional(),
    deliveryMessage: z.string().max(4000).nullable().optional(),
    botId: z.string().optional(),
  })
  .strict();

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  return NextResponse.json(await prisma.offer.update({ where: { id }, data: parsed.data }));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.offer.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

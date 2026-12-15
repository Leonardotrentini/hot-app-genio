import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().min(1).optional(),
  botId: z.string().nullable().optional(),
  botIdsJson: z.string().optional(),
  channelId: z.string().nullable().optional(),
  x1AccountId: z.string().nullable().optional(),
  trackingPixelId: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  return NextResponse.json(await prisma.smartLink.update({ where: { id }, data: parsed.data }));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.smartLink.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

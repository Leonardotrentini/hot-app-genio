import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const body = await req.json();
  const plan = await prisma.plan.update({ where: { id }, data: body });
  return NextResponse.json(plan);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.plan.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { registrarPixX1 } from "@/lib/x1";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ valorCents: z.number().int().min(1).max(100_000_00) });

/** PIX enviado nesta conversa. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Valor inválido" }, { status: 400 });
  if (!(await prisma.x1Conversa.count({ where: { id } }))) {
    return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 });
  }
  return NextResponse.json({ id: await registrarPixX1(id, parsed.data.valorCents) }, { status: 201 });
}

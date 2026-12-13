import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/crypto";
import { pixelSchema, semToken } from "@/lib/tracking-api";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = pixelSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Dados inválidos" }, { status: 400 });
  const { token, webhookUrl, ...d } = parsed.data;
  const p = await prisma.trackingPixel.update({
    where: { id },
    data: {
      ...d,
      ...(webhookUrl !== undefined ? { webhookUrl: webhookUrl || null } : {}),
      ...(token ? { tokenEnc: encrypt(token.trim()) } : {}),
    },
  });
  return NextResponse.json(semToken(p));
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.trackingPixel.delete({ where: { id } });
  await prisma.smartLink.updateMany({ where: { trackingPixelId: id }, data: { trackingPixelId: null } });
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/crypto";
import { pixelSchema, semToken } from "@/lib/tracking-api";

export async function GET() {
  const pixels = await prisma.trackingPixel.findMany({ orderBy: { createdAt: "asc" } });
  return NextResponse.json(pixels.map(semToken));
}

export async function POST(req: Request) {
  const parsed = pixelSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Dados inválidos" }, { status: 400 });
  const { token, webhookUrl, ...d } = parsed.data;
  if (!token) return NextResponse.json({ error: "Token da API de Conversões obrigatório" }, { status: 400 });
  const p = await prisma.trackingPixel.create({
    data: { ...d, webhookUrl: webhookUrl || null, tokenEnc: encrypt(token.trim()) },
  });
  return NextResponse.json(semToken(p), { status: 201 });
}

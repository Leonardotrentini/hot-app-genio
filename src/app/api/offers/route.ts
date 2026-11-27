import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const botId = new URL(req.url).searchParams.get("botId") || undefined;
  const type = new URL(req.url).searchParams.get("type") || undefined;
  const offers = await prisma.offer.findMany({
    where: { botId, type },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(offers);
}

const schema = z.object({
  botId: z.string(),
  type: z.enum(["order_bump", "upsell", "downsell", "renewal"]),
  stage: z.string().default("initial"),
  name: z.string().min(1),
  message: z.string().default(""),
  priceCents: z.number().int().optional().nullable(),
  discountPct: z.number().int().optional().nullable(),
  planIdsJson: z.string().optional(),
  isActive: z.boolean().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const offer = await prisma.offer.create({ data: parsed.data });
  return NextResponse.json(offer);
}

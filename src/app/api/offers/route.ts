import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { defaultStageFor } from "@/lib/offers";

export async function GET(req: Request) {
  const botId = new URL(req.url).searchParams.get("botId") || undefined;
  const type = new URL(req.url).searchParams.get("type") || undefined;
  const offers = await prisma.offer.findMany({
    where: { botId, type, ...viaBot(modeloDaReq(req)) },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(offers);
}

const schema = z.object({
  botId: z.string(),
  type: z.enum(["order_bump", "upsell", "downsell", "renewal"]),
  /** padrão = etapa natural do tipo (downsell → downsell, upsell → upsell, renewal → renewal) */
  stage: z.enum(["initial", "upsell", "downsell", "renewal", "subscription", "mailing"]).optional(),
  name: z.string().min(1),
  message: z.string().default(""),
  priceCents: z.number().int().optional().nullable(),
  discountPct: z.number().int().optional().nullable(),
  planIdsJson: z.string().optional(),
  isActive: z.boolean().optional(),
  deliveryMessage: z.string().max(4000).nullable().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const offer = await prisma.offer.create({
    data: { ...parsed.data, stage: parsed.data.stage ?? defaultStageFor(parsed.data.type) },
  });
  return NextResponse.json(offer);
}

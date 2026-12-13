import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";

export async function GET(req?: Request) {
  const items = await prisma.automation.findMany({
    where: viaBot(modeloDaReq(req)),
    include: { bot: { select: { id: true, name: true, username: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(items);
}

const schema = z.object({
  botId: z.string(),
  name: z.string().min(1),
  triggerType: z.string().default("start"),
  isActive: z.boolean().default(true),
  graphJson: z.string().optional(),
  startMessage: z.string().optional().nullable(),
  ctaText: z.string().optional().nullable(),
  syntrexId: z.number().optional().nullable(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  const item = await prisma.automation.create({
    data: {
      ...parsed.data,
      graphJson: parsed.data.graphJson || "{}",
    },
  });
  return NextResponse.json(item);
}

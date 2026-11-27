import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const items = await prisma.mailing.findMany({
    include: { bot: { select: { name: true, username: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(items);
}

const schema = z.object({
  botId: z.string(),
  name: z.string().min(1),
  message: z.string().min(1),
  audience: z.string().default("all"),
  sendType: z.enum(["once", "recurring"]).default("once"),
  speed: z.enum(["slow", "normal", "fast"]).default("normal"),
  scheduleAt: z.string().optional().nullable(),
  everyHours: z.number().optional().nullable(),
  durationDays: z.number().optional().nullable(),
  discountPct: z.number().optional().nullable(),
  bumpEnabled: z.boolean().optional(),
  planIdsJson: z.string().optional(),
  status: z.string().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const data = parsed.data;
  const item = await prisma.mailing.create({
    data: {
      ...data,
      scheduleAt: data.scheduleAt ? new Date(data.scheduleAt) : null,
      status: data.status || (data.scheduleAt ? "scheduled" : "draft"),
    },
  });
  return NextResponse.json(item);
}

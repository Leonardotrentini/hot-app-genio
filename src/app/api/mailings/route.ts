import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { parseBrazilLocalDateTime } from "@/lib/security";

export async function GET(req?: Request) {
  const items = await prisma.mailing.findMany({
    where: viaBot(modeloDaReq(req)),
    include: { bot: { select: { name: true, username: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(items);
}

const schema = z.object({
  botId: z.string(),
  name: z.string().min(1),
  message: z.string().min(1),
  audience: z
    .string()
    .regex(/^(all|customers|active_members|pix_unpaid:\d{1,3})$/)
    .default("all"),
  sendType: z.enum(["once", "recurring"]).default("once"),
  speed: z.enum(["slow", "normal", "fast"]).default("normal"),
  scheduleAt: z.string().optional().nullable(),
  everyHours: z.number().optional().nullable(),
  durationDays: z.number().optional().nullable(),
  discountPct: z.number().optional().nullable(),
  bumpEnabled: z.boolean().optional(),
  planIdsJson: z.string().optional(),
  status: z.string().optional(),
  sendNow: z.boolean().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const data = parsed.data;
  const scheduleAt = data.sendNow
    ? new Date()
    : data.scheduleAt
      ? parseBrazilLocalDateTime(data.scheduleAt)
      : null;
  const item = await prisma.mailing.create({
    data: {
      botId: data.botId,
      name: data.name,
      message: data.message,
      audience: data.audience,
      sendType: data.sendType,
      speed: data.speed,
      everyHours: data.everyHours ?? null,
      durationDays: data.durationDays ?? null,
      discountPct: data.discountPct ?? null,
      bumpEnabled: data.bumpEnabled ?? false,
      planIdsJson: data.planIdsJson || "[]",
      scheduleAt,
      status: data.status || (scheduleAt ? "scheduled" : "draft"),
    },
  });
  return NextResponse.json(item);
}

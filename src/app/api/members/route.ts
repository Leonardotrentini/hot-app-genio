import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { grantMembership } from "@/lib/memberships";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const status = url.searchParams.get("status") || undefined;
  const channelId = url.searchParams.get("channelId") || undefined;
  const q = url.searchParams.get("q") || undefined;

  const members = await prisma.membership.findMany({
    where: {
      status: status || undefined,
      channelId: channelId || undefined,
      OR: q
        ? [
            { telegramUserId: { contains: q } },
            { telegramUsername: { contains: q } },
          ]
        : undefined,
    },
    include: {
      channel: { select: { id: true, title: true } },
      bot: { select: { id: true, name: true, username: true } },
      plan: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(members);
}

const grantSchema = z.object({
  botId: z.string(),
  channelId: z.string(),
  telegramUserId: z.string().min(1),
  telegramUsername: z.string().optional(),
  planId: z.string().optional(),
  durationDays: z.number().int().positive().default(30),
});

export async function POST(req: Request) {
  const parsed = grantSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const membership = await grantMembership(parsed.data);
  await prisma.auditLog.create({
    data: {
      botId: parsed.data.botId,
      action: "membership.granted",
      meta: JSON.stringify({
        membershipId: membership.id,
        telegramUserId: membership.telegramUserId,
      }),
    },
  });

  return NextResponse.json(membership);
}

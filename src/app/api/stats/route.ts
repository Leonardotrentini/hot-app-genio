import { NextResponse } from "next/server";
import { addDays, startOfDay } from "date-fns";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const now = new Date();
  const today = startOfDay(now);
  const in7 = addDays(now, 7);

  const [
    bots,
    channels,
    activeMembers,
    expiringSoon,
    plans,
    paidToday,
    pending,
    leads,
    conversations,
    mailings,
  ] = await Promise.all([
    prisma.bot.count({ where: { isActive: true } }),
    prisma.channel.count({ where: { isActive: true } }),
    prisma.membership.count({ where: { status: "active", expiresAt: { gt: now } } }),
    prisma.membership.count({ where: { status: "active", expiresAt: { gt: now, lte: in7 } } }),
    prisma.plan.count({ where: { isActive: true } }),
    prisma.order.aggregate({
      where: { status: "paid", paidAt: { gte: today } },
      _sum: { amountCents: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: { status: "pending" },
      _sum: { amountCents: true },
      _count: true,
    }),
    prisma.lead.count(),
    prisma.conversation.count(),
    prisma.mailing.count(),
  ]);

  const byType = await prisma.order.groupBy({
    by: ["type"],
    where: { status: "paid", paidAt: { gte: today } },
    _sum: { amountCents: true },
  });

  return NextResponse.json({
    bots,
    channels,
    activeMembers,
    expiringSoon,
    plans,
    leads,
    conversations,
    mailings,
    revenueTodayCents: paidToday._sum.amountCents || 0,
    salesToday: paidToday._count,
    pendingCents: pending._sum.amountCents || 0,
    pendingCount: pending._count,
    upsellCents: byType.find((t) => t.type === "upsell")?._sum.amountCents || 0,
    downsellCents: byType.find((t) => t.type === "downsell")?._sum.amountCents || 0,
  });
}

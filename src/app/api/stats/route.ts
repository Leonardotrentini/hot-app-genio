import { NextResponse } from "next/server";
import { addDays, startOfDay } from "date-fns";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq, viaBot } from "@/lib/modelos";

export async function GET(req?: Request) {
  const modelo = modeloDaReq(req);
  const vb = viaBot(modelo);
  const now = new Date();
  // "Hoje" em America/Sao_Paulo
  const brParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = brParts.find((p) => p.type === "year")?.value;
  const m = brParts.find((p) => p.type === "month")?.value;
  const d = brParts.find((p) => p.type === "day")?.value;
  const today = y && m && d ? new Date(`${y}-${m}-${d}T00:00:00-03:00`) : startOfDay(now);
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
    prisma.bot.count({ where: { isActive: true, ...botWhere(modelo) } }),
    prisma.channel.count({ where: { isActive: true, ...vb } }),
    prisma.membership.count({ where: { status: "active", expiresAt: { gt: now }, ...vb } }),
    prisma.membership.count({ where: { status: "active", expiresAt: { gt: now, lte: in7 }, ...vb } }),
    prisma.plan.count({ where: { isActive: true, ...vb } }),
    prisma.order.aggregate({
      where: { status: "paid", paidAt: { gte: today }, ...vb },
      _sum: { amountCents: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: { status: "pending", ...vb },
      _sum: { amountCents: true },
      _count: true,
    }),
    prisma.lead.count({ where: vb }),
    prisma.conversation.count({ where: vb }),
    prisma.mailing.count({ where: vb }),
  ]);

  const byType = await prisma.order.groupBy({
    by: ["type"],
    where: { status: "paid", paidAt: { gte: today }, ...vb },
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

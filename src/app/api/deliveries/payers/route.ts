import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTransactionStatus, isPaidStatus } from "@/lib/amplopay";
import { markOrderPaid } from "@/lib/funnel";
import { planDeliveryChannelIds } from "@/lib/delivery";
import { getChatMemberCount } from "@/lib/telegram";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const planId = url.searchParams.get("planId");
  const sync = url.searchParams.get("sync") === "1";

  if (!planId) {
    return NextResponse.json({ error: "Informe planId" }, { status: 400 });
  }

  const plan = await prisma.plan.findUnique({
    where: { id: planId },
    include: {
      channel: { select: { id: true, title: true, chatId: true } },
      bot: { select: { id: true, name: true, username: true } },
    },
  });
  if (!plan) return NextResponse.json({ error: "Plano não encontrado" }, { status: 404 });

  let syncedPaid = 0;
  if (sync) {
    const pending = await prisma.order.findMany({
      where: {
        planId,
        status: { in: ["pending", "expired"] },
        amplopayId: { not: null },
      },
      take: 80,
      orderBy: { createdAt: "desc" },
    });

    for (const order of pending) {
      if (!order.amplopayId || order.amplopayId.startsWith("mock_")) continue;
      try {
        const tx = await getTransactionStatus(order.amplopayId);
        const status = String(tx?.status || tx?.transaction?.status || "");
        if (isPaidStatus(status)) {
          await markOrderPaid(order.id);
          syncedPaid += 1;
        }
      } catch {
        // ignore individual sync failures
      }
    }
  }

  const orders = await prisma.order.findMany({
    where: { planId, status: "paid" },
    orderBy: { paidAt: "desc" },
    take: 1000,
    select: {
      id: true,
      telegramUserId: true,
      telegramUsername: true,
      amountCents: true,
      paidAt: true,
      createdAt: true,
      amplopayId: true,
      status: true,
    },
  });

  const payerMap = new Map<
    string,
    {
      telegramUserId: string;
      telegramUsername: string | null;
      ordersCount: number;
      lastPaidAt: string | null;
      totalCents: number;
      orderIds: string[];
    }
  >();

  for (const o of orders) {
    const cur = payerMap.get(o.telegramUserId);
    if (!cur) {
      payerMap.set(o.telegramUserId, {
        telegramUserId: o.telegramUserId,
        telegramUsername: o.telegramUsername,
        ordersCount: 1,
        lastPaidAt: (o.paidAt || o.createdAt).toISOString(),
        totalCents: o.amountCents,
        orderIds: [o.id],
      });
    } else {
      cur.ordersCount += 1;
      cur.totalCents += o.amountCents;
      cur.orderIds.push(o.id);
      const paidIso = (o.paidAt || o.createdAt).toISOString();
      if (!cur.lastPaidAt || paidIso > cur.lastPaidAt) {
        cur.lastPaidAt = paidIso;
        cur.telegramUsername = o.telegramUsername || cur.telegramUsername;
      }
    }
  }

  const deliveryChannelIds = planDeliveryChannelIds(plan);
  const deliveryChannelsRaw = deliveryChannelIds.length
    ? await prisma.channel.findMany({
        where: { id: { in: deliveryChannelIds } },
        include: { bot: { select: { tokenEnc: true } } },
      })
    : [];

  const deliveryChannels = [];
  for (const ch of deliveryChannelsRaw) {
    let telegramMembers: number | null = null;
    const trackedActive = await prisma.membership.count({
      where: { channelId: ch.id, status: "active", expiresAt: { gt: new Date() } },
    });
    if (!ch.chatId.startsWith("pending:") && ch.bot?.tokenEnc) {
      try {
        telegramMembers = await getChatMemberCount(ch.bot.tokenEnc, ch.chatId);
      } catch {
        telegramMembers = null;
      }
    }
    deliveryChannels.push({
      id: ch.id,
      title: ch.title,
      chatId: ch.chatId,
      telegramMembers,
      trackedActive,
    });
  }

  const memberships = await prisma.membership.findMany({
    where: {
      planId,
      telegramUserId: { in: [...payerMap.keys()] },
      status: "active",
    },
    select: {
      telegramUserId: true,
      channelId: true,
      expiresAt: true,
      status: true,
    },
  });

  const accessByUser = new Map<string, Array<{ channelId: string; expiresAt: string }>>();
  for (const m of memberships) {
    const list = accessByUser.get(m.telegramUserId) || [];
    list.push({ channelId: m.channelId, expiresAt: m.expiresAt.toISOString() });
    accessByUser.set(m.telegramUserId, list);
  }

  const payers = [...payerMap.values()]
    .map((p) => ({
      ...p,
      activeAccess: accessByUser.get(p.telegramUserId) || [],
    }))
    .sort((a, b) => String(b.lastPaidAt || "").localeCompare(String(a.lastPaidAt || "")));

  return NextResponse.json({
    plan: {
      id: plan.id,
      name: plan.name,
      botId: plan.botId,
      bot: plan.bot,
      channelId: plan.channelId,
      channel: plan.channel,
      extraChannelIdsJson: plan.extraChannelIdsJson,
      durationDays: plan.durationDays,
      deliveryChannels,
    },
    syncedPaid,
    paidOrdersCount: orders.length,
    payersCount: payers.length,
    payers,
  });
}

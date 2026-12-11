import { prisma } from "./prisma";
import { getTransactionStatus, isPaidStatus } from "./amplopay";
import { deliverPlanAccess, planDeliveryChannelIds } from "./delivery";

/**
 * Confirma PIX pendentes na AmploPay e dispara entrega automática.
 * Roda no cron — não depende de clique no painel.
 */
export async function syncPendingAmploPayPayments(limit = 60) {
  const { markOrderPaid } = await import("./funnel");

  const pending = await prisma.order.findMany({
    where: {
      status: "pending",
      amplopayId: { not: null },
      createdAt: { gte: new Date(Date.now() - 48 * 3600 * 1000) },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  let checked = 0;
  let paid = 0;
  let failed = 0;

  for (const order of pending) {
    if (!order.amplopayId || order.amplopayId.startsWith("mock_")) continue;
    checked += 1;
    try {
      const tx = await getTransactionStatus(order.amplopayId);
      const status = String(tx?.status || tx?.transaction?.status || "");
      if (!isPaidStatus(status)) continue;
      await markOrderPaid(order.id);
      paid += 1;
    } catch {
      failed += 1;
    }
  }

  return { checked, paid, failed, pending: pending.length };
}

/**
 * Pedidos já pagos sem membership ativa no canal do plano → reenvia entrega.
 */
export async function retryMissingDeliveries(limit = 40) {
  const paid = await prisma.order.findMany({
    where: {
      status: "paid",
      paidAt: { gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
    },
    include: { plan: true },
    orderBy: { paidAt: "desc" },
    take: limit,
  });

  let retried = 0;
  let skipped = 0;
  let failed = 0;

  for (const order of paid) {
    const channelIds = planDeliveryChannelIds(order.plan);
    if (channelIds.length === 0) {
      skipped += 1;
      continue;
    }

    const active = await prisma.membership.count({
      where: {
        botId: order.botId,
        telegramUserId: order.telegramUserId,
        channelId: { in: channelIds },
        status: "active",
        expiresAt: { gt: new Date() },
      },
    });

    if (active > 0) {
      skipped += 1;
      continue;
    }

    try {
      await deliverPlanAccess({
        botId: order.botId,
        planId: order.planId,
        telegramUserId: order.telegramUserId,
        telegramUsername: order.telegramUsername,
      });
      retried += 1;
    } catch {
      failed += 1;
    }
  }

  return { retried, skipped, failed };
}

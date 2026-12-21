import { prisma } from "./prisma";
import { deliverPlanAccess, planDeliveryChannelIds } from "./delivery";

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

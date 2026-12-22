import { addDays } from "date-fns";
import { prisma } from "./prisma";
import { deliverPlanAccess, planDeliveryChannelIds } from "./delivery";

/**
 * Pedidos pagos cuja entrega falhou → reenvia. Acesso que já durou o tempo comprado (venceu, saiu ou foi
 * removido) não é entrega que faltou: não libera de novo.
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

    const pagoEm = order.paidAt ?? order.createdAt;
    const entregue = await prisma.membership.count({
      where: {
        botId: order.botId,
        telegramUserId: order.telegramUserId,
        channelId: { in: channelIds },
        OR: [
          { status: "active", expiresAt: { gt: new Date() } },
          // a entrega sempre deixa o vencimento em "pagamento + duração do plano" ou depois
          { expiresAt: { gte: addDays(pagoEm, order.plan.durationDays || 3650) } },
        ],
      },
    });

    if (entregue > 0) {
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

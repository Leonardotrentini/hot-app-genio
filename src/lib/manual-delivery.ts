/** Pedidos pagos que precisam de entrega feita à mão (plano manual, order bump ou bônus). */
import { prisma } from "./prisma";
import { formatBRL } from "./amplopay";

export async function listOrdersForDelivery(input: {
  botId?: string;
  planId?: string;
  desde?: string;
  incluirEntregues?: boolean;
  limite?: number;
}) {
  const since = input.desde ? new Date(input.desde) : undefined;
  if (since && Number.isNaN(since.getTime())) throw new Error("desde inválido (use ISO, ex.: 2026-12-01T00:00:00-03:00)");

  const orders = await prisma.order.findMany({
    where: {
      status: "paid",
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.planId ? { planId: input.planId } : {}),
      ...(since ? { paidAt: { gte: since } } : {}),
      ...(input.incluirEntregues ? {} : { deliveredAt: null }),
      OR: [{ type: "order_bump" }, { plan: { deliveryType: "manual" } }, { bonusManual: { not: null } }],
    },
    include: { plan: { select: { name: true, deliveryType: true } }, bot: { select: { name: true, username: true } } },
    orderBy: { paidAt: "desc" },
    take: Math.min(input.limite ?? 100, 500),
  });

  const leads = await prisma.lead.findMany({
    where: { OR: orders.map((o) => ({ botId: o.botId, telegramUserId: o.telegramUserId })) },
    select: { botId: true, telegramUserId: true, firstName: true, lastName: true, telegramUsername: true },
  });
  const leadOf = (o: { botId: string; telegramUserId: string }) =>
    leads.find((l) => l.botId === o.botId && l.telegramUserId === o.telegramUserId);

  return orders.map((o) => {
    const lead = leadOf(o);
    const username = o.telegramUsername || lead?.telegramUsername;
    return {
      orderId: o.id,
      cliente: [lead?.firstName, lead?.lastName].filter(Boolean).join(" ") || null,
      username: username ? `@${username}` : null,
      telegramUserId: o.telegramUserId,
      item: o.plan.name,
      tipo: o.type === "order_bump" ? "order bump" : o.plan.deliveryType === "manual" ? "plano manual" : "bônus",
      bonusParaEntregar: o.bonusManual,
      valor: formatBRL(o.amountCents),
      bot: o.bot.username ? `@${o.bot.username}` : o.bot.name,
      pagoEm: o.paidAt,
      entregue: Boolean(o.deliveredAt),
      entregueEm: o.deliveredAt,
    };
  });
}

export async function markOrderDelivered(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, deliveredAt: true } });
  if (!order) throw new Error("Pedido não encontrado");
  if (order.status !== "paid") throw new Error(`Pedido não está pago (status ${order.status})`);
  if (order.deliveredAt) return { ok: true, orderId, jaEstavaEntregue: true, entregueEm: order.deliveredAt };
  const updated = await prisma.order.update({ where: { id: orderId }, data: { deliveredAt: new Date() } });
  return { ok: true, orderId, entregueEm: updated.deliveredAt };
}

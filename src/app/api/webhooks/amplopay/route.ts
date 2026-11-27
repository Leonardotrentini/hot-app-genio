import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { markOrderPaid } from "@/lib/funnel";
import { isPaidStatus } from "@/lib/amplopay";

function expectedWebhookToken() {
  return process.env.AMPLOPAY_WEBHOOK_TOKEN || process.env.AMPLOPAY_SECRET_KEY || "";
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const event = String(body.event || "").toUpperCase();
  const token = String(body.token || "");
  const expected = expectedWebhookToken();

  // Em produção exige token quando configurado
  if (process.env.NODE_ENV === "production" && expected && token !== expected) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }
  if (expected && token && token !== expected) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }

  const tx = (body.transaction || body.data || body) as Record<string, unknown>;
  const id = String(tx.id || body.transactionId || body.id || "");
  const identifier = String(tx.identifier || tx.clientIdentifier || body.identifier || "");
  const status = String(tx.status || body.status || "");

  if (!id && !identifier) return NextResponse.json({ ok: true });

  const order = await prisma.order.findFirst({
    where: {
      OR: [
        ...(id ? [{ amplopayId: id }] : []),
        ...(identifier
          ? [{ amplopayIdentifier: identifier }, { amplopayId: identifier }]
          : []),
      ],
    },
  });

  if (!order) return NextResponse.json({ ok: true, found: false });

  const paidByEvent = event === "TRANSACTION_PAID";
  const paidByStatus = isPaidStatus(status);

  if (paidByEvent || paidByStatus) {
    await markOrderPaid(order.id);
  }

  if (
    event === "TRANSACTION_CANCELED" ||
    ["CANCELED", "CANCELLED", "FAILED"].includes(status.toUpperCase())
  ) {
    if (order.status === "pending") {
      await prisma.order.update({ where: { id: order.id }, data: { status: "canceled" } });
    }
  }

  return NextResponse.json({ ok: true });
}

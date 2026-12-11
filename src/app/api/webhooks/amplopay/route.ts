import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { markOrderPaid } from "@/lib/funnel";
import { getTransactionStatus, isPaidStatus } from "@/lib/amplopay";

function expectedWebhookToken() {
  return (
    process.env.AMPLOPAY_WEBHOOK_TOKEN?.trim() ||
    process.env.AMPLOPAY_SECRET_KEY?.trim() ||
    ""
  );
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const event = String(body.event || "").toUpperCase();
  const tx = (body.transaction || body.data || body) as Record<string, unknown>;
  const id = String(tx.id || body.transactionId || body.id || "");
  const identifier = String(tx.identifier || tx.clientIdentifier || body.identifier || "");
  const status = String(tx.status || body.status || "");

  const expected = expectedWebhookToken();
  const headerToken =
    req.headers.get("x-amplopay-token") ||
    req.headers.get("x-webhook-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    "";
  const bodyToken = String(body.token || body.webhookToken || "");
  const token = headerToken || bodyToken;

  let authorized = Boolean(expected && token && token === expected);

  // Fallback: se o token não bater, confirma pagamento direto na API AmploPay
  if (!authorized && id && (event === "TRANSACTION_PAID" || isPaidStatus(status))) {
    try {
      const remote = await getTransactionStatus(id);
      const remoteStatus = String(remote?.status || remote?.transaction?.status || "");
      if (isPaidStatus(remoteStatus)) authorized = true;
    } catch {
      // ignore
    }
  }

  if (!authorized) {
    return NextResponse.json({ error: "token inválido" }, { status: 401 });
  }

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

  if (!order) {
    // tenta casar pelo externalId do produto (checkout AmploPay)
    const items = Array.isArray(body.orderItems) ? body.orderItems : [];
    const externalIds = items
      .map((it: any) => String(it?.product?.externalId || ""))
      .filter(Boolean);
    return NextResponse.json({
      ok: true,
      found: false,
      hint: externalIds.length
        ? "Pedido local não encontrado — cobrança precisa nascer no bot (PIX HOT Ops)"
        : undefined,
    });
  }

  const paidByEvent = event === "TRANSACTION_PAID";
  const paidByStatus = isPaidStatus(status);

  if (paidByEvent || paidByStatus) {
    await markOrderPaid(order.id);
    return NextResponse.json({ ok: true, delivered: true, orderId: order.id });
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

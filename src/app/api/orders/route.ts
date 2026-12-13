import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { markOrderPaid } from "@/lib/funnel";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const status = url.searchParams.get("status") || undefined;
  const botId = url.searchParams.get("botId") || undefined;
  const orders = await prisma.order.findMany({
    where: { status, botId, ...viaBot(modeloDaReq(req)) },
    include: {
      plan: { select: { name: true } },
      bot: { select: { name: true, username: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return NextResponse.json(orders);
}

export async function PATCH(req: Request) {
  const body = await req.json();
  if (body.action === "mark_paid" && body.id) {
    const order = await markOrderPaid(body.id);
    return NextResponse.json(order);
  }
  return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
}

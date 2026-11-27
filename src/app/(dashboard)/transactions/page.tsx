"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Button, Card, PageHeader, Select } from "@/components/ui";

type Order = {
  id: string;
  type: string;
  status: string;
  amountCents: number;
  provider: string;
  telegramUsername: string | null;
  telegramUserId: string;
  createdAt: string;
  plan: { name: string };
  bot: { name: string };
};

export default function TransactionsPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [status, setStatus] = useState("");

  async function load() {
    const qs = status ? `?status=${status}` : "";
    setOrders(await fetch(`/api/orders${qs}`).then((r) => r.json()));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function markPaid(id: string) {
    await fetch("/api/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_paid", id }),
    });
    load();
  }

  const paid = orders.filter((o) => o.status === "paid");
  const pending = orders.filter((o) => o.status === "pending");

  return (
    <div>
      <PageHeader title="Transações" subtitle="Pedidos PIX e status de pagamento" />
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Card><div className="text-xs text-white/50">TOTAL</div><div className="text-2xl text-white">{orders.length}</div></Card>
        <Card><div className="text-xs text-white/50">PAGAS</div><div className="text-2xl text-white">{paid.length}</div></Card>
        <Card><div className="text-xs text-white/50">PENDENTES</div><div className="text-2xl text-white">{pending.length}</div></Card>
      </div>
      <div className="mb-4 max-w-xs">
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos os status</option>
          <option value="pending">Pendentes</option>
          <option value="paid">Pagas</option>
          <option value="expired">Expiradas</option>
        </Select>
      </div>
      <div className="space-y-3">
        {orders.map((o) => (
          <Card key={o.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="font-medium text-white">
                  #{o.id.slice(-5)} · {o.type} · {o.plan.name}
                </div>
                <div className="text-sm text-white/50">
                  {o.bot.name} · {o.telegramUsername || o.telegramUserId} · {o.provider}
                </div>
                <div className="mt-1 text-xs text-white/40">
                  {o.status} · R$ {(o.amountCents / 100).toFixed(2)} · {format(new Date(o.createdAt), "dd/MM/yyyy HH:mm")}
                </div>
              </div>
              {o.status === "pending" ? (
                <Button onClick={() => markPaid(o.id)}>Marcar pago + entregar</Button>
              ) : null}
            </div>
          </Card>
        ))}
        {orders.length === 0 ? <Card><p className="text-sm text-white/50">Nenhuma transação.</p></Card> : null}
      </div>
    </div>
  );
}

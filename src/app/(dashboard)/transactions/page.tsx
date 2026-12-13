"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Receipt } from "lucide-react";
import { Button, Card, EmptyState, PageHeader, Segmented, Skeleton, Stat, StatusBadge } from "@/components/ui";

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

type Filtro = "" | "pending" | "paid" | "expired";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function TransactionsPage() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [status, setStatus] = useState<Filtro>("");
  const [marcando, setMarcando] = useState<string | null>(null);

  async function load() {
    const qs = status ? `?status=${status}` : "";
    setOrders(await fetch(`/api/orders${qs}`).then((r) => r.json()));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function markPaid(id: string) {
    setMarcando(id);
    await fetch("/api/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_paid", id }),
    });
    setMarcando(null);
    load();
  }

  const lista = orders ?? [];
  const paid = lista.filter((o) => o.status === "paid");
  const pending = lista.filter((o) => o.status === "pending");
  const receita = paid.reduce((a, o) => a + o.amountCents, 0);

  return (
    <div>
      <PageHeader title="Transações" subtitle="Pedidos PIX e status de pagamento" />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Total de pedidos" value={orders ? lista.length : "—"} />
        <Stat label="Pagos" value={orders ? paid.length : "—"} hint={orders ? brl(receita) : undefined} />
        <Stat label="Pendentes" value={orders ? pending.length : "—"} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented<Filtro>
          value={status}
          onChange={setStatus}
          options={[
            { value: "", label: "Todos" },
            { value: "pending", label: "Pendentes" },
            { value: "paid", label: "Pagos" },
            { value: "expired", label: "Expirados" },
          ]}
        />
        {orders ? <span className="text-[13px] text-white/40">{lista.length} pedidos</span> : null}
      </div>

      <Card flush>
        {orders === null ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : lista.length === 0 ? (
          <EmptyState icon={<Receipt className="h-4 w-4" />} title="Nenhuma transação" description="Os pedidos PIX aparecem aqui assim que forem gerados." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-white/40">
                  <th className="px-5 py-3 font-medium">Pedido</th>
                  <th className="px-3 py-3 font-medium">Cliente</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Valor</th>
                  <th className="px-3 py-3 font-medium">Data</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {lista.map((o) => (
                  <tr key={o.id} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-5 py-3">
                      <div className="font-medium text-white/90">{o.plan.name}</div>
                      <div className="text-xs text-white/40">
                        <span className="font-mono">#{o.id.slice(-5)}</span> · {o.type} · {o.bot.name}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="text-white/75">{o.telegramUsername ? `@${o.telegramUsername.replace(/^@/, "")}` : o.telegramUserId}</div>
                      <div className="text-xs text-white/35">{o.provider}</div>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-white tabular-nums">{brl(o.amountCents)}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-white/50 tabular-nums">
                      {format(new Date(o.createdAt), "dd/MM/yy HH:mm")}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {o.status === "pending" ? (
                        <Button size="sm" variant="secondary" loading={marcando === o.id} onClick={() => markPaid(o.id)}>
                          Marcar pago e entregar
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Receipt } from "lucide-react";
import { Button, PageHeader, Segmented, Stat, StatusBadge } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { toast } from "@/components/feedback";
import { texto } from "@/lib/labels";

type Order = {
  id: string;
  type: string;
  status: string;
  amountCents: number;
  provider: string;
  telegramUsername: string | null;
  telegramUserId: string;
  bonusManual?: string | null;
  deliveredAt?: string | null;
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
    const res = await fetch("/api/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_paid", id }),
    });
    setMarcando(null);
    if (res.ok) toast.success("Pedido marcado como pago", { descricao: "A entrega foi disparada." });
    else toast.error("Não deu para marcar como pago", { descricao: (await res.json().catch(() => ({}))).error });
    load();
  }

  async function marcarEntregue(id: string) {
    setMarcando(id);
    const res = await fetch("/api/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_delivered", id }),
    });
    setMarcando(null);
    if (res.ok) toast.success("Bônus marcado como entregue");
    else toast.error("Não deu para marcar", { descricao: (await res.json().catch(() => ({}))).error });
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

      <DataTable<Order>
        rows={orders}
        rowKey={(o) => o.id}
        search={(o) => [o.id, o.plan.name, o.bot.name, o.telegramUsername ?? '', o.telegramUserId, o.type].join(' ')}
        searchPlaceholder="Buscar por plano, @usuário, bot…"
        initialSort={{ key: "data", dir: "desc" }}
        toolbar={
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
        }
        empty={{
          icon: <Receipt className="h-4 w-4" />,
          title: "Nenhuma transação",
          description: "Os pedidos PIX aparecem aqui assim que forem gerados.",
        }}
        columns={[
          {
            key: "pedido",
            header: "Pedido",
            sort: (o) => o.plan.name,
            cell: (o) => (
              <>
                <div className="font-medium text-fg">{o.plan.name}</div>
                <div className="text-xs text-fg-3">
                  <span className="font-mono">#{o.id.slice(-5)}</span> · {texto("tipoPedido", o.type)} · {o.bot.name}
                </div>
                {o.bonusManual ? (
                  <div className={`text-xs ${o.deliveredAt ? "text-fg-4" : "text-amber-300"}`}>
                    🎁 {o.deliveredAt ? "Bônus entregue" : "Bônus a entregar"}: {o.bonusManual}
                  </div>
                ) : null}
              </>
            ),
          },
          {
            key: "cliente",
            header: "Cliente",
            sort: (o) => o.telegramUsername ?? o.telegramUserId,
            cell: (o) => (
              <>
                <div className="text-fg-2">{o.telegramUsername ? `@${o.telegramUsername.replace(/^@/, "")}` : o.telegramUserId}</div>
                <div className="text-xs text-fg-4">{o.provider}</div>
              </>
            ),
          },
          { key: "status", header: "Status", sort: (o) => o.status, cell: (o) => <StatusBadge status={o.status} /> },
          {
            key: "valor",
            header: "Valor",
            align: "right",
            sort: (o) => o.amountCents,
            cell: (o) => <span className="font-medium text-fg tabular-nums">{brl(o.amountCents)}</span>,
          },
          {
            key: "data",
            header: "Data",
            sort: (o) => new Date(o.createdAt).getTime(),
            hideOnMobile: true,
            cell: (o) => (
              <span className="whitespace-nowrap text-fg-3 tabular-nums">{format(new Date(o.createdAt), "dd/MM/yy HH:mm")}</span>
            ),
          },
          {
            key: "acao",
            header: "",
            align: "right",
            cell: (o) =>
              o.status === "pending" ? (
                <Button size="sm" variant="secondary" loading={marcando === o.id} onClick={() => markPaid(o.id)}>
                  Marcar pago e entregar
                </Button>
              ) : o.bonusManual && !o.deliveredAt ? (
                <Button size="sm" variant="secondary" loading={marcando === o.id} onClick={() => marcarEntregue(o.id)}>
                  Bônus entregue
                </Button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

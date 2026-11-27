"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, Stat } from "@/components/ui";

type Stats = {
  bots: number;
  channels: number;
  activeMembers: number;
  expiringSoon: number;
  plans: number;
  leads: number;
  conversations: number;
  mailings: number;
  revenueTodayCents: number;
  salesToday: number;
  pendingCents: number;
  pendingCount: number;
  upsellCents: number;
  downsellCents: number;
};

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    fetch("/api/stats").then((r) => r.json()).then(setStats);
  }, []);

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Visão geral da operação" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Faturamento hoje" value={stats ? brl(stats.revenueTodayCents) : "—"} />
        <Stat label="Vendas hoje" value={stats?.salesToday ?? "—"} />
        <Stat label="Pendentes" value={stats ? `${stats.pendingCount} · ${brl(stats.pendingCents)}` : "—"} />
        <Stat label="Leads" value={stats?.leads ?? "—"} />
        <Stat label="Bots ativos" value={stats?.bots ?? "—"} />
        <Stat label="Membros ativos" value={stats?.activeMembers ?? "—"} />
        <Stat label="Upsell hoje" value={stats ? brl(stats.upsellCents) : "—"} />
        <Stat label="Downsell hoje" value={stats ? brl(stats.downsellCents) : "—"} />
      </div>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {[
          { href: "/bots", title: "Conectar bot", desc: "Token BotFather + webhook" },
          { href: "/plans", title: "Criar planos", desc: "SKU com entregável no canal" },
          { href: "/funnel", title: "Order bump / Downsell", desc: "Ofertas do funil" },
          { href: "/mailings", title: "Disparos", desc: "Campanhas e recorrência" },
          { href: "/payments", title: "AmploPay", desc: "Gateway PIX" },
          { href: "/conversations", title: "Conversas", desc: "Inbox e PIX manual" },
        ].map((a) => (
          <Link key={a.href} href={a.href}>
            <Card className="h-full transition hover:border-[#9dff14]/40">
              <div className="font-medium text-white">{a.title}</div>
              <div className="mt-1 text-sm text-white/50">{a.desc}</div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

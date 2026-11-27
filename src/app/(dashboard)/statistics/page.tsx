"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, Stat } from "@/components/ui";

type Stats = {
  revenueTodayCents: number;
  salesToday: number;
  pendingCents: number;
  pendingCount: number;
  leads: number;
  activeMembers: number;
  bots: number;
  upsellCents: number;
  downsellCents: number;
  conversations: number;
  mailings: number;
};

function brl(c: number) {
  return (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function StatisticsPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    fetch("/api/stats").then((r) => r.json()).then(setStats);
  }, []);

  return (
    <div>
      <PageHeader title="Estatísticas" subtitle="Desempenho consolidado" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Faturamento hoje" value={stats ? brl(stats.revenueTodayCents) : "—"} />
        <Stat label="Vendas" value={stats?.salesToday ?? "—"} />
        <Stat label="Pendentes" value={stats ? brl(stats.pendingCents) : "—"} />
        <Stat label="Leads" value={stats?.leads ?? "—"} />
        <Stat label="Membros ativos" value={stats?.activeMembers ?? "—"} />
        <Stat label="Upsell" value={stats ? brl(stats.upsellCents) : "—"} />
        <Stat label="Downsell" value={stats ? brl(stats.downsellCents) : "—"} />
        <Stat label="Conversas" value={stats?.conversations ?? "—"} />
      </div>
      <Card className="mt-6 text-sm text-white/60">
        Funil operacional: lead → planos → order bump → PIX → entrega → upsell/downsell.
        Use Transações e Conversas para detalhar cada etapa.
      </Card>
    </div>
  );
}

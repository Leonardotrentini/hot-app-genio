"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bot,
  Clock,
  CreditCard,
  GitBranch,
  Gem,
  Megaphone,
  MessageSquare,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  Zap,
  UserPlus,
  ShoppingBag,
} from "lucide-react";
import { Card, CardHeader, PageHeader, Stat } from "@/components/ui";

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

function saudacao() {
  const h = new Date().getHours();
  return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}

const ICON = "h-4 w-4";
const ATALHOS = [
  { href: "/bots", title: "Conectar bot", desc: "Token do BotFather e webhook", icon: Bot },
  { href: "/plans", title: "Criar planos", desc: "SKU com entregável no canal", icon: Gem },
  { href: "/funnel", title: "Order bump e downsell", desc: "Ofertas do funil", icon: GitBranch },
  { href: "/mailings", title: "Disparos", desc: "Campanhas e recorrência", icon: Megaphone },
  { href: "/payments", title: "AmploPay", desc: "Gateway PIX", icon: CreditCard },
  { href: "/conversations", title: "Conversas", desc: "Inbox e PIX manual", icon: MessageSquare },
];

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [hoje, setHoje] = useState("");

  useEffect(() => {
    fetch("/api/stats")
      .then((r) => r.json())
      .then((s: Stats) => {
        setStats(s);
        setHoje(new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }));
      });
  }, []);

  const v = <T,>(fn: (s: Stats) => T) => (stats ? fn(stats) : "—");

  return (
    <div>
      <PageHeader eyebrow={hoje || " "} title={hoje ? saudacao() : "Dashboard"} subtitle="Resumo da operação de hoje" />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          emphasis
          label="Faturamento hoje"
          value={v((s) => brl(s.revenueTodayCents)) as string}
          icon={<Wallet className={ICON} />}
          hint={stats ? `${stats.salesToday} ${stats.salesToday === 1 ? "venda" : "vendas"} confirmadas` : " "}
        />
        <Stat label="Vendas hoje" value={v((s) => s.salesToday) as number} icon={<ShoppingBag className={ICON} />} />
        <Stat
          label="PIX pendentes"
          value={v((s) => s.pendingCount) as number}
          icon={<Clock className={ICON} />}
          hint={stats ? `${brl(stats.pendingCents)} aguardando` : " "}
        />
        <Stat label="Leads" value={v((s) => s.leads) as number} icon={<UserPlus className={ICON} />} />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Bots ativos" value={v((s) => s.bots) as number} icon={<Bot className={ICON} />} />
        <Stat
          label="Membros ativos"
          value={v((s) => s.activeMembers) as number}
          icon={<Users className={ICON} />}
          hint={stats && stats.expiringSoon ? `${stats.expiringSoon} vencendo em breve` : undefined}
        />
        <Stat label="Upsell hoje" value={v((s) => brl(s.upsellCents)) as string} icon={<TrendingUp className={ICON} />} />
        <Stat
          label="Downsell hoje"
          value={v((s) => brl(s.downsellCents)) as string}
          icon={<TrendingDown className={ICON} />}
        />
      </div>

      <Card className="mt-8" flush>
        <div className="px-5 pt-5">
          <CardHeader
            className="!mb-3"
            title={
              <span className="flex items-center gap-2">
                <Zap className="h-3.5 w-3.5 text-accent" /> Atalhos
              </span>
            }
            description="Os pontos de partida mais usados"
          />
        </div>
        <div className="grid border-t border-line sm:grid-cols-2 lg:grid-cols-3">
          {ATALHOS.map((a) => {
            const Icon = a.icon;
            return (
              <Link
                key={a.href}
                href={a.href}
                className="group flex items-center gap-3.5 border-b border-line px-5 py-4 transition-colors hover:bg-white/[0.025] sm:[&:nth-child(odd)]:border-r lg:[&:nth-child(odd)]:border-r-0 lg:[&:not(:nth-child(3n))]:border-r"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-white/[0.03] text-white/50 transition-colors group-hover:text-accent">
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-white/90">{a.title}</span>
                  <span className="block truncate text-[13px] text-white/40">{a.desc}</span>
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-white/20 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white/60" />
              </Link>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

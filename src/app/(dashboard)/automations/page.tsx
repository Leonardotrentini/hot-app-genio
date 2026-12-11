"use client";

import { useEffect, useState } from "react";
import { Button, Card, PageHeader } from "@/components/ui";

type Automation = {
  id: string;
  name: string;
  syntrexId: number | null;
  isActive: boolean;
  triggerType: string;
  executions: number;
  startMessage: string | null;
  ctaText: string | null;
  bot: { id: string; name: string; username: string | null };
  updatedAt: string;
};

export default function AutomationsPage() {
  const [items, setItems] = useState<Automation[]>([]);
  const [msg, setMsg] = useState("");

  async function load() {
    const res = await fetch("/api/automations");
    setItems(await res.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function toggle(id: string, isActive: boolean) {
    setMsg("");
    const res = await fetch(`/api/automations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setMsg(!isActive ? "Automação ativada e sincronizada no bot" : "Automação pausada");
    load();
  }

  const active = items.filter((i) => i.isActive).length;

  return (
    <div>
      <PageHeader
        title="Automações"
        subtitle="Fluxos importados da Syntrex + controle de ativação"
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Card>
          <div className="text-xs uppercase tracking-wide text-white/50">Total</div>
          <div className="mt-2 text-3xl font-semibold text-white">{items.length}</div>
        </Card>
        <Card>
          <div className="text-xs uppercase tracking-wide text-white/50">Ativas</div>
          <div className="mt-2 text-3xl font-semibold text-white">{active}</div>
        </Card>
        <Card>
          <div className="text-xs uppercase tracking-wide text-white/50">Origem</div>
          <div className="mt-2 text-lg font-semibold text-white">Syntrex → HOT Ops</div>
        </Card>
      </div>

      {msg ? <p className="mb-4 text-sm text-[#9dff14]">{msg}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {items.map((a) => (
          <Card key={a.id}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-medium text-white">{a.name}</div>
                <div className="mt-1 text-sm text-white/50">
                  Bot: {a.bot.name}
                  {a.bot.username ? ` (@${a.bot.username})` : ""}
                </div>
                <div className="mt-1 text-xs text-white/40">
                  Trigger: {a.triggerType}
                  {a.syntrexId ? ` · Syntrex #${a.syntrexId}` : ""}
                  {` · exec ${a.executions}`}
                </div>
                {a.ctaText ? (
                  <div className="mt-2 text-xs text-white/55">CTA: {a.ctaText}</div>
                ) : null}
              </div>
              <Button
                variant={a.isActive ? "danger" : "primary"}
                onClick={() => toggle(a.id, a.isActive)}
              >
                {a.isActive ? "Pausar" : "Ativar"}
              </Button>
            </div>
            {a.startMessage ? (
              <p className="mt-4 line-clamp-4 whitespace-pre-wrap text-sm text-white/70">
                {a.startMessage.replace(/<[^>]+>/g, "")}
              </p>
            ) : null}
          </Card>
        ))}
        {items.length === 0 ? (
          <Card>
            <p className="text-sm text-white/50">
              Nenhuma automação importada. Rode o import da Syntrex.
            </p>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

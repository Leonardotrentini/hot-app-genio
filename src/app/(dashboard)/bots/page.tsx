"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, TextArea } from "@/components/ui";
import { BotSetupGuide } from "@/components/setup-guide";

type Bot = {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  startMessage: string;
  channels: number;
  memberships: number;
};

export default function BotsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [startMessage, setStartMessage] = useState(
    "Olá! Bem-vindo. Use o botão abaixo para obter acesso.",
  );
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  async function load() {
    const res = await fetch("/api/bots");
    setBots(await res.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    const res = await fetch("/api/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, token, startMessage }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setMsg(data.error || "Erro ao criar bot");
      return;
    }
    setMsg(data.note || "Bot criado");
    setName("");
    setToken("");
    load();
  }

  async function toggle(bot: Bot) {
    await fetch(`/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !bot.isActive }),
    });
    load();
  }

  async function remove(id: string) {
    if (!confirm("Excluir este bot?")) return;
    await fetch(`/api/bots/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div>
      <PageHeader
        title="Bots"
        subtitle="Crie no @BotFather e conecte o token aqui"
      />

      <div className="mb-6">
        <BotSetupGuide />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium text-white">Novo bot</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Nome interno</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <Label>Token do BotFather</Label>
              <Input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456:ABC..."
                required
              />
            </div>
            <div>
              <Label>Mensagem /start</Label>
              <TextArea
                rows={3}
                value={startMessage}
                onChange={(e) => setStartMessage(e.target.value)}
              />
            </div>
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
            <p className="text-xs text-white/40">
              Localhost: depois de conectar, deixe rodando{" "}
              <code className="rounded bg-black/40 px-1 text-[#9dff14]">npm run telegram:poll</code>
            </p>
            <Button type="submit" disabled={loading}>
              {loading ? "Validando..." : "Conectar bot"}
            </Button>
          </form>
        </Card>

        <div className="space-y-3">
          {bots.map((bot) => (
            <Card key={bot.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-white">{bot.name}</div>
                  <div className="text-sm text-white/50">
                    @{bot.username || "—"} · {bot.channels} canais · {bot.memberships} membros
                  </div>
                  <div
                    className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${
                      bot.isActive
                        ? "bg-[#9dff14]/15 text-[#9dff14]"
                        : "bg-white/10 text-white/50"
                    }`}
                  >
                    {bot.isActive ? "Ativo" : "Pausado"}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => toggle(bot)}>
                    {bot.isActive ? "Pausar" : "Ativar"}
                  </Button>
                  <Button variant="danger" onClick={() => remove(bot.id)}>
                    Excluir
                  </Button>
                </div>
              </div>
            </Card>
          ))}
          {bots.length === 0 ? (
            <Card>
              <p className="text-sm text-white/50">Nenhum bot conectado ainda.</p>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

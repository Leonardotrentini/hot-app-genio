"use client";

import { FormEvent, useEffect, useState } from "react";
import { format } from "date-fns";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { confirmar, escolher } from "@/components/feedback";

type Bot = { id: string; name: string };
type Channel = { id: string; title: string; botId: string; isVault?: boolean };
type Plan = { id: string; name: string; durationDays: number };
type Member = {
  id: string;
  telegramUserId: string;
  telegramUsername: string | null;
  status: string;
  expiresAt: string;
  channel: { id: string; title: string; botId: string };
  bot: { id: string; name: string };
  plan: { name: string } | null;
};

export default function MembersPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [status, setStatus] = useState("active");
  const [form, setForm] = useState({
    botId: "",
    channelId: "",
    planId: "",
    telegramUserId: "",
    telegramUsername: "",
    durationDays: 30,
  });
  const [msg, setMsg] = useState("");

  async function load() {
    const qs = status ? `?status=${status}` : "";
    const [m, b, c, p] = await Promise.all([
      fetch(`/api/members${qs}`).then((r) => r.json()),
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
      fetch("/api/plans").then((r) => r.json()),
    ]);
    setMembers(m);
    setBots(b);
    setChannels(c);
    setPlans(p);
    setForm((f) => ({
      ...f,
      botId: f.botId || b[0]?.id || "",
      channelId: f.channelId || c[0]?.id || "",
      planId: f.planId || p[0]?.id || "",
      durationDays: f.durationDays || p[0]?.durationDays || 30,
    }));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function onGrant(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        planId: form.planId || undefined,
        telegramUsername: form.telegramUsername || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setMsg("Acesso liberado");
    setForm((f) => ({ ...f, telegramUserId: "", telegramUsername: "" }));
    load();
  }

  async function revoke(id: string) {
    const ok = await confirmar({
      titulo: "Revogar acesso?",
      descricao: "O membro é removido do canal agora e perde o acesso.",
      acao: "Revogar e remover",
      perigo: true,
    });
    if (!ok) return;
    await fetch(`/api/members/${id}`, { method: "DELETE" });
    load();
  }

  async function move(id: string, botId: string, currentChannelId: string) {
    const options = channels.filter((c) => c.botId === botId && c.id !== currentChannelId && !c.isVault);
    if (!options.length) {
      setMsg("Não há outro canal deste bot para mover.");
      return;
    }
    const pick = await escolher({
      titulo: "Mover para qual canal?",
      descricao: "O membro entra no canal escolhido e sai do atual.",
      opcoes: options.map((c, i) => ({ value: String(i), label: c.title })),
      acao: "Mover",
    });
    const idx = pick === null ? -1 : Number(pick);
    if (!options[idx]) return;
    const res = await fetch(`/api/members/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetChannelId: options[idx].id, kickFromOld: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Falha ao mover");
      return;
    }
    setMsg(`Movido para ${options[idx].title}`);
    load();
  }

  const filteredChannels = channels.filter((c) => !c.isVault && (!form.botId || c.botId === form.botId));

  return (
    <div>
      <PageHeader title="Membros" subtitle="Liberar e revogar acessos manualmente" />

      <div className="mb-4 flex gap-2">
        {["active", "expired", "revoked", ""].map((s) => (
          <Button
            key={s || "all"}
            variant={status === s ? "primary" : "secondary"}
            onClick={() => setStatus(s)}
          >
            {s === "" ? "Todos" : s}
          </Button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium tracking-[-0.01em] text-white">Liberar acesso</h2>
          <form onSubmit={onGrant} className="space-y-3">
            <div>
              <Label>Bot</Label>
              <Select
                value={form.botId}
                onChange={(e) => setForm({ ...form, botId: e.target.value })}
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Canal</Label>
              <Select
                value={form.channelId}
                onChange={(e) => setForm({ ...form, channelId: e.target.value })}
              >
                {filteredChannels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Plano (opcional)</Label>
              <Select
                value={form.planId}
                onChange={(e) => {
                  const plan = plans.find((p) => p.id === e.target.value);
                  setForm({
                    ...form,
                    planId: e.target.value,
                    durationDays: plan?.durationDays || form.durationDays,
                  });
                }}
              >
                <option value="">Sem plano</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.durationDays}d)
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Telegram User ID</Label>
              <Input
                value={form.telegramUserId}
                onChange={(e) => setForm({ ...form, telegramUserId: e.target.value })}
                required
              />
            </div>
            <div>
              <Label>Username (opcional)</Label>
              <Input
                value={form.telegramUsername}
                onChange={(e) => setForm({ ...form, telegramUsername: e.target.value })}
              />
            </div>
            <div>
              <Label>Duração (dias)</Label>
              <Input
                type="number"
                min={1}
                value={form.durationDays}
                onChange={(e) =>
                  setForm({ ...form, durationDays: Number(e.target.value) || 1 })
                }
              />
            </div>
            {msg ? <p className="text-sm text-accent">{msg}</p> : null}
            <Button type="submit">Liberar</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {members.map((m) => (
            <Card key={m.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-white">
                    {m.telegramUsername ? `@${m.telegramUsername}` : m.telegramUserId}
                  </div>
                  <div className="text-sm text-fg-3">
                    {m.channel.title} · {m.bot.name}
                    {m.plan ? ` · ${m.plan.name}` : ""}
                  </div>
                  <div className="mt-1 text-xs text-fg-3">
                    {m.status} · expira {format(new Date(m.expiresAt), "dd/MM/yyyy HH:mm")}
                  </div>
                </div>
                {m.status === "active" ? (
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => move(m.id, m.bot.id, m.channel.id)}
                    >
                      Mover
                    </Button>
                    <Button variant="danger" onClick={() => revoke(m.id)}>
                      Revogar
                    </Button>
                  </div>
                ) : null}
              </div>
            </Card>
          ))}
          {members.length === 0 ? (
            <Card>
              <p className="text-sm text-fg-3">Nenhum membro neste filtro.</p>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

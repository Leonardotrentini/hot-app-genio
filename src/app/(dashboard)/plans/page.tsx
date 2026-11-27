"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select, TextArea } from "@/components/ui";

type Bot = { id: string; name: string };
type Channel = { id: string; title: string; botId: string };
type Plan = {
  id: string;
  name: string;
  priceCents: number;
  durationDays: number;
  billingType: string;
  deliveryType: string;
  channelId: string | null;
  accessMethod: string;
  isActive: boolean;
  amplopayExternalId?: string | null;
  amplopayCheckoutUrl?: string | null;
  amplopaySyncedAt?: string | null;
  bot?: { name: string } | null;
  channel?: { title: string } | null;
  _count?: { orders: number };
};

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [form, setForm] = useState({
    botId: "",
    name: "",
    price: "19.90",
    durationDays: 7,
    billingType: "one_time",
    deliveryType: "channel",
    channelId: "",
    accessMethod: "invite_link",
    deliveryMessage: "",
  });
  const [msg, setMsg] = useState("");

  async function load() {
    const [p, b, c] = await Promise.all([
      fetch("/api/plans").then((r) => r.json()),
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
    ]);
    setPlans(p);
    setBots(b);
    setChannels(c);
    setForm((f) => ({
      ...f,
      botId: f.botId || b[0]?.id || "",
      channelId: f.channelId || c[0]?.id || "",
    }));
  }

  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const priceCents = Math.round(Number(form.price.replace(",", ".")) * 100);
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        botId: form.botId || null,
        name: form.name,
        priceCents,
        durationDays: form.durationDays,
        billingType: form.billingType,
        deliveryType: form.deliveryType,
        channelId: form.channelId || null,
        accessMethod: form.accessMethod,
        deliveryMessage: form.deliveryMessage || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    const sync = data.amplopaySync;
    setMsg(
      sync?.ok
        ? "Plano criado e sincronizado na AmploPay"
        : sync?.skipped
          ? "Plano criado (sync AmploPay pulado — mock/credenciais)"
          : sync?.error
            ? `Plano criado. Sync AmploPay: ${String(sync.error).slice(0, 120)}`
            : "Plano criado",
    );
    setForm((f) => ({ ...f, name: "" }));
    load();
  }

  return (
    <div>
      <PageHeader title="Planos" subtitle="Produtos/SKU com preço, duração e entregável" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg text-white">Novo plano</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Bot</Label>
              <Select value={form.botId} onChange={(e) => setForm({ ...form, botId: e.target.value })}>
                <option value="">Global</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Nome</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Preço (R$)</Label>
                <Input value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </div>
              <div>
                <Label>Duração (dias)</Label>
                <Input type="number" value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) || 1 })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Cobrança</Label>
                <Select value={form.billingType} onChange={(e) => setForm({ ...form, billingType: e.target.value })}>
                  <option value="one_time">Pagamento único</option>
                  <option value="subscription">Assinatura</option>
                </Select>
              </div>
              <div>
                <Label>Entrega</Label>
                <Select value={form.deliveryType} onChange={(e) => setForm({ ...form, deliveryType: e.target.value })}>
                  <option value="channel">Canal</option>
                  <option value="link">Link</option>
                  <option value="message">Mensagem</option>
                </Select>
              </div>
            </div>
            {form.deliveryType === "channel" ? (
              <>
                <div>
                  <Label>Canal</Label>
                  <Select value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })}>
                    <option value="">Selecione</option>
                    {channels.filter((c) => !form.botId || c.botId === form.botId).map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Método de acesso</Label>
                  <Select value={form.accessMethod} onChange={(e) => setForm({ ...form, accessMethod: e.target.value })}>
                    <option value="invite_link">Link de acesso</option>
                    <option value="auto_add">Adicionar auto.</option>
                  </Select>
                </div>
              </>
            ) : null}
            <div>
              <Label>Mensagem pós-pagamento</Label>
              <TextArea rows={2} value={form.deliveryMessage} onChange={(e) => setForm({ ...form, deliveryMessage: e.target.value })} />
            </div>
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
            <Button type="submit">Criar plano</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {plans.map((p) => (
            <Card key={p.id}>
              <div className="font-medium text-white">{p.name}</div>
              <div className="text-sm text-white/50">
                R$ {(p.priceCents / 100).toFixed(2)} · {p.durationDays}d · {p.billingType} · {p.deliveryType}
                {p.channel ? ` · ${p.channel.title}` : ""}
                {p.bot ? ` · ${p.bot.name}` : ""}
              </div>
              <div className="mt-1 text-xs text-white/40">
                {p._count?.orders || 0} pedidos
                {p.amplopaySyncedAt
                  ? " · AmploPay OK"
                  : p.amplopayExternalId
                    ? " · AmploPay pendente"
                    : ""}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

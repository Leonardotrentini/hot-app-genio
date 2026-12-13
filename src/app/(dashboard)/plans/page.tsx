"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select, TextArea } from "@/components/ui";
import { confirmar } from "@/components/feedback";
import { ActionMenu } from "@/components/overlays";
import { Eye, EyeOff, Trash2 } from "lucide-react";

type Bot = { id: string; name: string };
type Channel = { id: string; title: string; botId: string; isVault?: boolean };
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
  botId?: string | null;
  deliveryMessage?: string | null;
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(true);

  async function load() {
    const [p, b, c] = await Promise.all([
      fetch("/api/plans").then((r) => r.json()),
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
    ]);
    setPlans(p);
    setBots(b);
    // canais-cofre nunca aparecem como opção de entrega
    const delivery = (c as Channel[]).filter((ch) => !ch.isVault);
    setChannels(delivery);
    setForm((f) => ({
      ...f,
      botId: f.botId || b[0]?.id || "",
      channelId: f.channelId || delivery[0]?.id || "",
    }));
  }

  useEffect(() => {
    load();
  }, []);

  function startEdit(p: Plan) {
    setEditingId(p.id);
    setForm({
      botId: p.botId || "",
      name: p.name,
      price: (p.priceCents / 100).toFixed(2),
      durationDays: p.durationDays,
      billingType: p.billingType,
      deliveryType: p.deliveryType,
      channelId: p.channelId || "",
      accessMethod: p.accessMethod || "invite_link",
      deliveryMessage: p.deliveryMessage || "",
    });
    setMsg("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm((f) => ({ ...f, name: "", deliveryMessage: "" }));
    setMsg("");
  }

  async function toggleActive(p: Plan) {
    const res = await fetch(`/api/plans/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    setMsg(res.ok ? `“${p.name}” ${p.isActive ? "desativado (saiu da venda)" : "ativado"}` : "Falha ao alterar");
    load();
  }

  async function removePlan(p: Plan) {
    if (!(await confirmar({ titulo: `Excluir o plano “${p.name}”?`, descricao: "Isso não pode ser desfeito.", acao: "Excluir plano", perigo: true }))) return;
    const res = await fetch(`/api/plans/${p.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      if (editingId === p.id) cancelEdit();
      setMsg(`“${p.name}” excluído`);
    } else {
      setMsg(data.error || "Falha ao excluir");
    }
    load();
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const priceCents = Math.round(Number(form.price.replace(",", ".")) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      setMsg("Preço inválido");
      return;
    }
    if (editingId) {
      const res = await fetch(`/api/plans/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botId: form.botId || null,
          name: form.name,
          priceCents,
          durationDays: form.durationDays,
          billingType: form.billingType,
          deliveryType: form.deliveryType,
          channelId: form.deliveryType === "channel" ? form.channelId || null : null,
          accessMethod: form.accessMethod,
          deliveryMessage: form.deliveryMessage || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || "Erro ao salvar");
        return;
      }
      setMsg(data.warning ? `Plano salvo. AmploPay: ${String(data.warning).slice(0, 120)}` : "Plano salvo ✅");
      setEditingId(null);
      setForm((f) => ({ ...f, name: "", deliveryMessage: "" }));
      load();
      return;
    }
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
          <h2 className="mb-4 text-lg text-white">
            {editingId ? "Editar plano" : "Novo plano"}
          </h2>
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
                  <option value="manual">Manual (entrego eu)</option>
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
            {msg ? <p className="text-sm text-accent">{msg}</p> : null}
            <div className="flex gap-2">
              <Button type="submit">{editingId ? "Salvar alterações" : "Criar plano"}</Button>
              {editingId ? (
                <Button type="button" variant="secondary" onClick={cancelEdit}>
                  Cancelar
                </Button>
              ) : null}
            </div>
          </form>
        </Card>

        <div className="space-y-3">
          <label className="flex items-center justify-end gap-2 text-xs text-fg-3">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />
            Mostrar desativados
          </label>
          {plans.filter((p) => showInactive || p.isActive).map((p) => (
            <Card
              key={p.id}
              className={`${p.isActive ? "" : "opacity-60"} ${editingId === p.id ? "ring-1 ring-accent" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
              <div className="font-medium text-white">
                {p.name}
                {!p.isActive ? (
                  <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-2xs uppercase text-fg-2">
                    Desativado
                  </span>
                ) : null}
              </div>
              <div className="text-sm text-fg-3">
                R$ {(p.priceCents / 100).toFixed(2)} · {p.durationDays}d · {p.billingType} · {p.deliveryType}
                {p.channel ? ` · ${p.channel.title}` : ""}
                {p.bot ? ` · ${p.bot.name}` : ""}
              </div>
              <div className="mt-1 text-xs text-fg-3">
                {p._count?.orders || 0} pedidos
                {p.amplopaySyncedAt
                  ? " · AmploPay OK"
                  : p.amplopayExternalId
                    ? " · AmploPay pendente"
                    : ""}
              </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(p)}>
                  Editar
                </Button>
                <ActionMenu
                  label={`Ações de ${p.name}`}
                  items={[
                    {
                      label: p.isActive ? "Desativar plano" : "Ativar plano",
                      icon: p.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />,
                      onSelect: () => void toggleActive(p),
                    },
                    "separator",
                    { label: "Excluir plano", icon: <Trash2 className="h-3.5 w-3.5" />, onSelect: () => void removePlan(p), danger: true },
                  ]}
                />
              </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

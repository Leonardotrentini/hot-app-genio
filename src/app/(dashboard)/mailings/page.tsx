"use client";

import { EmojiTextArea } from "@/components/emoji-textarea";
import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";

type Bot = { id: string; name: string };
type Mailing = {
  id: string;
  name: string;
  message: string;
  audience: string;
  status: string;
  sendType: string;
  everyHours: number | null;
  durationDays: number | null;
  discountPct: number | null;
  bumpEnabled: boolean;
  bot: { name: string };
};

const AUDIENCES = [
  ["all", "Todos os leads"],
  ["customers", "Já compraram"],
  ["active_members", "Membros ativos"],
  ["pix_unpaid:1", "Gerou PIX e não pagou (últimas 24h)"],
  ["pix_unpaid:7", "Gerou PIX e não pagou (últimos 7 dias)"],
  ["pix_unpaid:30", "Gerou PIX e não pagou (últimos 30 dias)"],
];

export default function MailingsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [items, setItems] = useState<Mailing[]>([]);
  const [form, setForm] = useState({
    botId: "",
    name: "",
    message: "",
    audience: "all",
    sendType: "once",
    everyHours: 6,
    durationDays: 5,
    discountPct: 0,
    bumpEnabled: false,
    scheduleAt: "",
  });
  const [msg, setMsg] = useState("");

  async function load() {
    const [b, m] = await Promise.all([
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/mailings").then((r) => r.json()),
    ]);
    setBots(b);
    setItems(m);
    setForm((f) => ({ ...f, botId: f.botId || b[0]?.id || "" }));
  }

  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/mailings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        everyHours: form.sendType === "recurring" ? form.everyHours : null,
        durationDays: form.sendType === "recurring" ? form.durationDays : null,
        discountPct: form.discountPct || null,
        scheduleAt: form.scheduleAt || null,
        sendNow: !form.scheduleAt,
        status: form.scheduleAt ? "scheduled" : "scheduled",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setMsg(form.scheduleAt ? "Disparo agendado (horário de Brasília)" : "Disparo enfileirado para envio");
    setForm((f) => ({ ...f, name: "", message: "" }));
    load();
  }

  return (
    <div>
      <PageHeader
        title="Disparos / Agenda"
        subtitle="Programe envios do bot (horário de Brasília). Posts de canal ficam em Canais."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg text-white">Novo disparo</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Bot</Label>
              <Select value={form.botId} onChange={(e) => setForm({ ...form, botId: e.target.value })}>
                {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div>
              <Label>Nome</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <Label>Público</Label>
              <Select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
                {AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </div>
            <div>
              <Label>Mensagem</Label>
              <EmojiTextArea rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required />
            </div>
            <div>
              <Label>Tipo de envio</Label>
              <Select value={form.sendType} onChange={(e) => setForm({ ...form, sendType: e.target.value })}>
                <option value="once">Envio único</option>
                <option value="recurring">Recorrente</option>
              </Select>
            </div>
            {form.sendType === "recurring" ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>A cada (horas)</Label>
                  <Input type="number" value={form.everyHours} onChange={(e) => setForm({ ...form, everyHours: Number(e.target.value) || 1 })} />
                </div>
                <div>
                  <Label>Duração (dias)</Label>
                  <Input type="number" value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) || 1 })} />
                </div>
              </div>
            ) : null}
            <div>
              <Label>Agendar (opcional)</Label>
              <Input type="datetime-local" value={form.scheduleAt} onChange={(e) => setForm({ ...form, scheduleAt: e.target.value })} />
            </div>
            <div>
              <Label>Desconto exclusivo %</Label>
              <Input type="number" value={form.discountPct} onChange={(e) => setForm({ ...form, discountPct: Number(e.target.value) || 0 })} />
            </div>
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" checked={form.bumpEnabled} onChange={(e) => setForm({ ...form, bumpEnabled: e.target.checked })} />
              Ativar Order Bump neste disparo
            </label>
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
            <Button type="submit">Publicar disparo</Button>
          </form>
        </Card>
        <div className="space-y-3">
          {items.map((m) => (
            <Card key={m.id}>
              <div className="font-medium text-white">{m.name}</div>
              <div className="text-sm text-white/50">
                {m.bot.name} · {AUDIENCES.find(([v]) => v === m.audience)?.[1] || m.audience} · {m.sendType} · {m.status}
              </div>
              <div className="mt-2 whitespace-pre-wrap text-xs text-white/40">{m.message}</div>
            </Card>
          ))}
          {items.length === 0 ? <Card><p className="text-sm text-white/50">Nenhum disparo.</p></Card> : null}
        </div>
      </div>
    </div>
  );
}

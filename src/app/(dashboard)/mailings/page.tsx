"use client";

import { FormEvent, useEffect, useState } from "react";
import { format } from "date-fns";
import { Megaphone, Plus, Repeat, Send } from "lucide-react";
import { Badge, Button, Input, Label, PageHeader, Segmented, Select } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { TelegramPreview } from "@/components/telegram-preview";
import { toast } from "@/components/feedback";
import { Sheet } from "@/components/overlays";
import { rotulo } from "@/lib/labels";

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
  scheduleAt?: string | null;
  sentCount?: number;
  createdAt?: string;
  bot: { name: string };
};

const AUDIENCES: [string, string][] = [
  ["all", "Todos os leads"],
  ["customers", "Já compraram"],
  ["active_members", "Membros ativos"],
  ["pix_unpaid:1", "Gerou PIX e não pagou (24h)"],
  ["pix_unpaid:7", "Gerou PIX e não pagou (7 dias)"],
  ["pix_unpaid:30", "Gerou PIX e não pagou (30 dias)"],
];
const publico = (v: string) => AUDIENCES.find(([k]) => k === v)?.[1] || v;
const strip = (t: string) => t.replace(/<[^>]+>/g, "").trim();

export default function MailingsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [items, setItems] = useState<Mailing[] | null>(null);
  const [novo, setNovo] = useState(false);

  async function load() {
    const [b, m] = await Promise.all([fetch("/api/bots").then((r) => r.json()), fetch("/api/mailings").then((r) => r.json())]);
    setBots(Array.isArray(b) ? b : []);
    setItems(Array.isArray(m) ? m : []);
  }

  useEffect(() => {
    void Promise.resolve().then(load);
  }, []);

  return (
    <div>
      <PageHeader
        title="Disparos"
        subtitle="Mensagens do bot para um público, na hora ou agendadas (horário de Brasília). Posts de canal ficam em Canais."
        actions={
          <Button size="sm" onClick={() => setNovo(true)}>
            <Plus className="h-3.5 w-3.5" /> Novo disparo
          </Button>
        }
      />

      <DataTable
        rows={items}
        rowKey={(m) => m.id}
        search={(m) => `${m.name} ${m.bot.name} ${strip(m.message)}`}
        searchPlaceholder="Buscar disparo, bot ou texto"
        empty={{
          icon: <Megaphone className="h-4 w-4" />,
          title: "Nenhum disparo ainda",
          description: "Mande uma mensagem para quem gerou PIX e não pagou, ou para todos os leads.",
          action: (
            <Button size="sm" onClick={() => setNovo(true)}>
              <Plus className="h-3.5 w-3.5" /> Novo disparo
            </Button>
          ),
        }}
        columns={[
          {
            key: "nome",
            header: "Disparo",
            sort: (m) => m.name.toLowerCase(),
            cell: (m) => (
              <div className="min-w-0 max-w-[420px]">
                <div className="truncate font-medium text-fg">{m.name}</div>
                <div className="truncate text-xs text-fg-3">{strip(m.message)}</div>
              </div>
            ),
          },
          {
            key: "publico",
            header: "Público",
            hideOnMobile: true,
            cell: (m) => (
              <div className="min-w-0">
                <div className="truncate text-fg-2">{publico(m.audience)}</div>
                <div className="truncate text-2xs text-fg-4">{m.bot.name}</div>
              </div>
            ),
          },
          {
            key: "envio",
            header: "Envio",
            hideOnMobile: true,
            sort: (m) => (m.scheduleAt ? new Date(m.scheduleAt).getTime() : 0),
            cell: (m) => (
              <div>
                <div className="inline-flex items-center gap-1.5 text-fg-2">
                  {m.sendType === "recurring" ? <Repeat className="h-3 w-3 text-fg-4" /> : <Send className="h-3 w-3 text-fg-4" />}
                  {m.sendType === "recurring" ? `A cada ${m.everyHours}h por ${m.durationDays}d` : "Envio único"}
                </div>
                {m.scheduleAt ? <div className="text-2xs text-fg-4 tabular-nums">{format(new Date(m.scheduleAt), "dd/MM HH:mm")}</div> : null}
              </div>
            ),
          },
          {
            key: "extras",
            header: "Extras",
            hideOnMobile: true,
            cell: (m) => (
              <div className="flex flex-wrap gap-1">
                {m.discountPct ? <Badge tone="accent">−{m.discountPct}%</Badge> : null}
                {m.bumpEnabled ? <Badge tone="info">Order bump</Badge> : null}
                {!m.discountPct && !m.bumpEnabled ? <span className="text-fg-4">—</span> : null}
              </div>
            ),
          },
          {
            key: "enviados",
            header: "Enviados",
            align: "right",
            sort: (m) => m.sentCount ?? 0,
            cell: (m) => <span className="text-fg-2 tabular-nums">{m.sentCount ?? 0}</span>,
          },
          {
            key: "status",
            header: "Status",
            sort: (m) => m.status,
            cell: (m) => {
              const r = rotulo("disparo", m.status);
              return (
                <Badge tone={r.tone} dot>
                  {r.label}
                </Badge>
              );
            },
          },
        ]}
      />

      <NovoDisparo
        key={novo ? "aberto" : "fechado"}
        open={novo}
        bots={bots}
        onClose={() => setNovo(false)}
        onDone={() => {
          setNovo(false);
          void load();
        }}
      />
    </div>
  );
}

function NovoDisparo({ open, bots, onClose, onDone }: { open: boolean; bots: Bot[]; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({
    botId: bots[0]?.id || "",
    name: "",
    message: "",
    audience: "all",
    sendType: "once" as "once" | "recurring",
    everyHours: 6,
    durationDays: 5,
    discountPct: 0,
    bumpEnabled: false,
    scheduleAt: "",
  });
  const [quando, setQuando] = useState<"agora" | "agendar">("agora");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const bot = bots.find((b) => b.id === form.botId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (quando === "agendar" && !form.scheduleAt) {
      setErro("Escolha a data e a hora do envio.");
      return;
    }
    setSalvando(true);
    const scheduleAt = quando === "agendar" ? form.scheduleAt : "";
    const res = await fetch("/api/mailings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        everyHours: form.sendType === "recurring" ? form.everyHours : null,
        durationDays: form.sendType === "recurring" ? form.durationDays : null,
        discountPct: form.discountPct || null,
        scheduleAt: scheduleAt || null,
        sendNow: !scheduleAt,
        status: "scheduled",
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSalvando(false);
    if (!res.ok) {
      setErro(data.error || "Erro ao criar o disparo");
      return;
    }
    toast.success(scheduleAt ? "Disparo agendado" : "Disparo na fila de envio", {
      descricao: scheduleAt ? `${format(new Date(scheduleAt), "dd/MM 'às' HH:mm")} (Brasília)` : undefined,
    });
    onDone();
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Novo disparo"
      description="O bot manda esta mensagem para o público escolhido."
      width={560}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-disparo" loading={salvando}>
            {quando === "agendar" ? "Agendar disparo" : "Enviar agora"}
          </Button>
        </>
      }
    >
      <form id="form-disparo" onSubmit={onSubmit} className="space-y-5">
        <section className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <Label>Nome interno</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Recuperação sexta" required autoFocus />
          </div>
          <div>
            <Label>Bot</Label>
            <Select value={form.botId} onChange={(e) => setForm({ ...form, botId: e.target.value })}>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Público</Label>
            <Select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
              {AUDIENCES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
        </section>

        <section className="border-t border-line pt-5">
          <Label>Mensagem</Label>
          <EmojiTextArea rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required />
          {form.message.trim() ? (
          <div className="mt-3">
            <TelegramPreview
              botName={bot?.name || "Bot"}
              texto={form.message}
              botoes={form.discountPct || form.bumpEnabled ? [{ texto: form.discountPct ? `Ver planos com ${form.discountPct}% off` : "Ver planos" }] : []}
            />
          </div>
          ) : null}
        </section>

        <section className="space-y-4 border-t border-line pt-5">
          <div className="flex flex-wrap gap-3">
            <div>
              <Label>Quando</Label>
              <Segmented
                value={quando}
                onChange={setQuando}
                options={[
                  { value: "agora", label: "Agora" },
                  { value: "agendar", label: "Agendar" },
                ]}
              />
            </div>
            <div>
              <Label>Repetição</Label>
              <Segmented
                value={form.sendType}
                onChange={(v) => setForm({ ...form, sendType: v })}
                options={[
                  { value: "once", label: "Uma vez" },
                  { value: "recurring", label: "Recorrente" },
                ]}
              />
            </div>
          </div>
          {quando === "agendar" ? (
            <div>
              <Label>Data e hora (Brasília)</Label>
              <Input type="datetime-local" value={form.scheduleAt} onChange={(e) => setForm({ ...form, scheduleAt: e.target.value })} />
            </div>
          ) : null}
          {form.sendType === "recurring" ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>A cada (horas)</Label>
                <Input type="number" min={1} value={form.everyHours} onChange={(e) => setForm({ ...form, everyHours: Number(e.target.value) || 1 })} />
              </div>
              <div>
                <Label>Por (dias)</Label>
                <Input type="number" min={1} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) || 1 })} />
              </div>
            </div>
          ) : null}
        </section>

        <section className="grid grid-cols-2 items-end gap-3 border-t border-line pt-5">
          <div>
            <Label>Desconto exclusivo</Label>
            <div className="relative">
              <Input
                type="number"
                min={0}
                max={90}
                className="pr-8"
                value={form.discountPct}
                onChange={(e) => setForm({ ...form, discountPct: Math.max(0, Number(e.target.value) || 0) })}
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-fg-4">%</span>
            </div>
          </div>
          <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-fg-2">
            <input type="checkbox" checked={form.bumpEnabled} onChange={(e) => setForm({ ...form, bumpEnabled: e.target.checked })} />
            Oferecer order bump
          </label>
        </section>

        {erro ? <p className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-300">{erro}</p> : null}
      </form>
    </Sheet>
  );
}

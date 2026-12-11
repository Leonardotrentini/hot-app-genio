"use client";

import { EmojiTextArea } from "@/components/emoji-textarea";
import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";

type Bot = { id: string; name: string };
type Offer = {
  id: string;
  type: string;
  stage: string;
  name: string;
  message: string;
  priceCents: number | null;
  discountPct: number | null;
  isActive: boolean;
};

const TYPES = [
  { id: "order_bump", label: "Order Bump" },
  { id: "upsell", label: "Upsell" },
  { id: "downsell", label: "Downsell" },
  { id: "renewal", label: "Renovação" },
];

export default function FunnelPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [botId, setBotId] = useState("");
  const [type, setType] = useState("order_bump");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [price, setPrice] = useState("8.90");
  const [discountPct, setDiscountPct] = useState(5);
  const [msg, setMsg] = useState("");

  async function load(id?: string) {
    const b = await fetch("/api/bots").then((r) => r.json());
    setBots(b);
    const selected = id || botId || b[0]?.id || "";
    setBotId(selected);
    if (!selected) return;
    const o = await fetch(`/api/offers?botId=${selected}`).then((r) => r.json());
    setOffers(o);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/offers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        botId,
        type,
        stage: type === "order_bump" ? "initial" : type,
        name,
        message,
        priceCents: type === "order_bump" ? Math.round(Number(price.replace(",", ".")) * 100) : null,
        discountPct: type === "downsell" ? discountPct : null,
        isActive: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setMsg("Oferta criada e ativa");
    setName("");
    load(botId);
  }

  async function toggle(o: Offer) {
    await fetch(`/api/offers/${o.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !o.isActive }),
    });
    load(botId);
  }

  return (
    <div>
      <PageHeader
        title="Funil / Ofertas"
        subtitle="Order Bump, Upsell, Downsell e Renovação (modo guiado)"
      />
      <div className="mb-4">
        <Label>Bot</Label>
        <Select
          value={botId}
          onChange={(e) => {
            setBotId(e.target.value);
            load(e.target.value);
          }}
        >
          {bots.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg text-white">Nova oferta</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Tipo</Label>
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                {TYPES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Nome</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <Label>Mensagem</Label>
              <EmojiTextArea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} required />
            </div>
            {type === "order_bump" ? (
              <div>
                <Label>Preço extra (R$)</Label>
                <Input value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
            ) : null}
            {type === "downsell" ? (
              <div>
                <Label>Desconto %</Label>
                <Input type="number" value={discountPct} onChange={(e) => setDiscountPct(Number(e.target.value) || 0)} />
              </div>
            ) : null}
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
            <Button type="submit">Salvar oferta</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {TYPES.map((t) => (
            <Card key={t.id}>
              <div className="mb-2 font-medium text-white">{t.label}</div>
              {offers.filter((o) => o.type === t.id).length === 0 ? (
                <p className="text-sm text-white/40">Nenhuma sequência configurada</p>
              ) : (
                offers
                  .filter((o) => o.type === t.id)
                  .map((o) => (
                    <div key={o.id} className="mb-3 border-t border-white/10 pt-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm text-white">{o.name}</div>
                          <div className="text-xs text-white/50 whitespace-pre-wrap">{o.message}</div>
                          <div className="mt-1 text-xs text-white/40">
                            {o.isActive ? "Ativo" : "Inativo"}
                            {o.priceCents != null ? ` · +R$ ${(o.priceCents / 100).toFixed(2)}` : ""}
                            {o.discountPct != null ? ` · -${o.discountPct}%` : ""}
                          </div>
                        </div>
                        <Button variant="secondary" onClick={() => toggle(o)}>
                          {o.isActive ? "Pausar" : "Ativar"}
                        </Button>
                      </div>
                    </div>
                  ))
              )}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

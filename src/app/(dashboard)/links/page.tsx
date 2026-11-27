"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";

type Bot = { id: string; name: string; username: string | null };
type LinkItem = {
  id: string;
  name: string;
  slug: string;
  source: string;
  distribution: string;
  clicks: number;
  botStarts: number;
};

export default function LinksPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [form, setForm] = useState({
    name: "",
    slug: "",
    botId: "",
    source: "facebook",
    distribution: "priority",
  });
  const [msg, setMsg] = useState("");

  async function load() {
    const [b, l] = await Promise.all([
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/links").then((r) => r.json()),
    ]);
    setBots(b);
    setLinks(l);
    setForm((f) => ({ ...f, botId: f.botId || b[0]?.id || "" }));
  }

  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const slug = form.slug || form.name.toLowerCase().replace(/\s+/g, "-");
    const res = await fetch("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        slug,
        botIdsJson: JSON.stringify(form.botId ? [form.botId] : []),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setMsg(`Link criado: /go/${slug}`);
    setForm((f) => ({ ...f, name: "", slug: "" }));
    load();
  }

  return (
    <div>
      <PageHeader title="Links e Leads" subtitle="Links inteligentes /go/slug → bot Telegram" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Nome da campanha</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <Label>Slug</Label>
              <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="minha-campanha" />
            </div>
            <div>
              <Label>Bot destino</Label>
              <Select value={form.botId} onChange={(e) => setForm({ ...form, botId: e.target.value })}>
                {bots.map((b) => <option key={b.id} value={b.id}>{b.name} {b.username ? `@${b.username}` : ""}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Origem</Label>
                <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                  <option value="facebook">Facebook</option>
                  <option value="tiktok">TikTok</option>
                  <option value="kwai">Kwai</option>
                </Select>
              </div>
              <div>
                <Label>Distribuição</Label>
                <Select value={form.distribution} onChange={(e) => setForm({ ...form, distribution: e.target.value })}>
                  <option value="priority">Prioridade</option>
                  <option value="round_robin">Alternado</option>
                  <option value="random">Aleatório</option>
                </Select>
              </div>
            </div>
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
            <Button type="submit">Gerar link</Button>
          </form>
        </Card>
        <div className="space-y-3">
          {links.map((l) => (
            <Card key={l.id}>
              <div className="font-medium text-white">{l.name}</div>
              <div className="text-sm text-[#9dff14]">/go/{l.slug}</div>
              <div className="text-xs text-white/50">
                {l.source} · {l.distribution} · {l.clicks} cliques · {l.botStarts} starts
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

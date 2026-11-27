"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, TextArea } from "@/components/ui";

type Shop = { id: string; internalName: string; publicName: string; bio: string | null; template: string };

export default function ShopsPage() {
  const [items, setItems] = useState<Shop[]>([]);
  const [form, setForm] = useState({ internalName: "", publicName: "", bio: "", location: "", template: "candy_pink" });

  async function load() {
    setItems(await fetch("/api/shops").then((r) => r.json()));
  }
  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/shops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setForm({ internalName: "", publicName: "", bio: "", location: "", template: "candy_pink" });
    load();
  }

  return (
    <div>
      <PageHeader title="Lojinha" subtitle="Vitrine pública do perfil" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <form onSubmit={onCreate} className="space-y-3">
            <div><Label>Nome interno</Label><Input value={form.internalName} onChange={(e) => setForm({ ...form, internalName: e.target.value })} required /></div>
            <div><Label>Nome público</Label><Input value={form.publicName} onChange={(e) => setForm({ ...form, publicName: e.target.value })} required /></div>
            <div><Label>Bio</Label><TextArea rows={3} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></div>
            <div><Label>Localização</Label><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
            <Button type="submit">Criar lojinha</Button>
          </form>
        </Card>
        <div className="space-y-3">
          {items.map((s) => (
            <Card key={s.id}>
              <div className="font-medium text-white">{s.publicName}</div>
              <div className="text-sm text-white/50">{s.internalName} · {s.template}</div>
              <div className="text-xs text-white/40">{s.bio}</div>
            </Card>
          ))}
          {items.length === 0 ? <Card><p className="text-sm text-white/50">Nenhuma lojinha.</p></Card> : null}
        </div>
      </div>
    </div>
  );
}

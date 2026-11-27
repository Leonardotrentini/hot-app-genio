"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select, TextArea } from "@/components/ui";

type Segment = {
  id: string;
  name: string;
  description: string | null;
  color: string;
  matchMode: string;
  isActive: boolean;
};

export default function SegmentsPage() {
  const [items, setItems] = useState<Segment[]>([]);
  const [form, setForm] = useState({
    name: "",
    description: "",
    color: "#9dff14",
    matchMode: "all",
  });

  async function load() {
    setItems(await fetch("/api/segments").then((r) => r.json()));
  }

  useEffect(() => {
    load();
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/segments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setForm({ name: "", description: "", color: "#9dff14", matchMode: "all" });
    load();
  }

  return (
    <div>
      <PageHeader title="Segmentos" subtitle="Grupos inteligentes para disparos" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Nome</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </div>
            <div>
              <Label>Descrição</Label>
              <TextArea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div>
              <Label>Combinação</Label>
              <Select value={form.matchMode} onChange={(e) => setForm({ ...form, matchMode: e.target.value })}>
                <option value="all">TODAS as condições (E)</option>
                <option value="any">PELO MENOS UMA (OU)</option>
              </Select>
            </div>
            <Button type="submit">Criar segmento</Button>
          </form>
        </Card>
        <div className="space-y-3">
          {items.map((s) => (
            <Card key={s.id}>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: s.color }} />
                <div className="font-medium text-white">{s.name}</div>
              </div>
              <div className="text-sm text-white/50">{s.description || "Sem descrição"} · {s.matchMode}</div>
            </Card>
          ))}
          {items.length === 0 ? <Card><p className="text-sm text-white/50">Nenhum segmento.</p></Card> : null}
        </div>
      </div>
    </div>
  );
}

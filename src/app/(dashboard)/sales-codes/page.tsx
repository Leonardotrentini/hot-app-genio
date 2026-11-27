"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader } from "@/components/ui";

type Code = { id: string; code: string; name: string | null; revenueCents: number; salesCount: number };

export default function SalesCodesPage() {
  const [items, setItems] = useState<Code[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  async function load() {
    setItems(await fetch("/api/sales-codes").then((r) => r.json()));
  }
  useEffect(() => { load(); }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/sales-codes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name }),
    });
    setCode("");
    setName("");
    load();
  }

  return (
    <div>
      <PageHeader title="Códigos de venda" subtitle="Acompanhe performance por código" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <form onSubmit={onCreate} className="space-y-3">
            <div><Label>Código</Label><Input value={code} onChange={(e) => setCode(e.target.value)} required /></div>
            <div><Label>Nome</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <Button type="submit">Criar código</Button>
          </form>
        </Card>
        <div className="space-y-3">
          {items.map((c) => (
            <Card key={c.id}>
              <div className="font-medium text-white">{c.code}</div>
              <div className="text-sm text-white/50">
                {c.name || "—"} · {c.salesCount} vendas · R$ {(c.revenueCents / 100).toFixed(2)}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

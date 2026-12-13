"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { useModelo } from "@/components/modelo-context";
import { confirmar } from "@/components/feedback";

type BotLite = { id: string; name: string; username: string | null; isActive: boolean };
type Modelo = { id: string; nome: string; cor: string; notas: string | null; ativo: boolean; bots: BotLite[] };
type BotRow = BotLite & { modeloId: string | null };

const CORES = ["#9dff14", "#f472b6", "#38bdf8", "#fbbf24", "#a78bfa", "#fb7185", "#34d399", "#f97316"];

export default function ModelosPage() {
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [bots, setBots] = useState<BotRow[]>([]);
  const [form, setForm] = useState({ nome: "", cor: CORES[1] });
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [versao, setVersao] = useState(0);
  const router = useRouter();
  const { trocar: trocarModelo } = useModelo();
  const load = () => setVersao((x) => x + 1);

  useEffect(() => {
    let vivo = true;
    // ?modeloId=todas ignora o filtro do seletor: aqui sempre aparecem todos os bots
    Promise.all([
      fetch("/api/modelos").then((r) => r.json()),
      fetch("/api/bots?modeloId=todas").then((r) => r.json()),
    ]).then(([m, b]) => {
      if (!vivo) return;
      setModelos(m.modelos || []);
      setBots(Array.isArray(b) ? b : []);
    });
    return () => {
      vivo = false;
    };
  }, [versao]);

  async function criar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    const res = await fetch("/api/modelos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const d = await res.json();
    setSalvando(false);
    if (!res.ok) return setMsg({ tipo: "erro", texto: d.error || "Erro ao criar" });
    setMsg({ tipo: "ok", texto: `Modelo "${d.nome}" criada. Agora atribua os bots dela abaixo.` });
    setForm({ nome: "", cor: CORES[(modelos.length + 2) % CORES.length] });
    load();
  }

  async function atribuir(botId: string, modeloId: string) {
    const res = await fetch(`/api/modelos/${modeloId || "sem"}/bots`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botIds: [botId] }),
    });
    const d = await res.json();
    if (!res.ok) return setMsg({ tipo: "erro", texto: d.error || "Erro ao atribuir" });
    setMsg(null);
    load();
  }

  async function excluir(m: Modelo) {
    if (!(await confirmar({ titulo: `Excluir a modelo "${m.nome}"?`, descricao: `Os ${m.bots.length} bot(s) dela ficam "sem modelo"; nada mais é apagado.`, acao: "Excluir modelo", perigo: true }))) return;
    const res = await fetch(`/api/modelos/${m.id}`, { method: "DELETE" });
    const d = await res.json();
    if (!res.ok) return setMsg({ tipo: "erro", texto: d.error || "Erro ao excluir" });
    setMsg({ tipo: "ok", texto: `Modelo excluída. ${d.botsLiberados} bot(s) ficaram sem modelo.` });
    load();
  }

  function filtrarPor(id: string) {
    trocarModelo(id);
    router.push("/");
  }

  const semModelo = bots.filter((b) => !b.modeloId);

  return (
    <div>
      <PageHeader
        title="Modelos"
        subtitle="Agrupe os bots de cada modelo. O seletor no menu lateral filtra o painel inteiro (bots, canais, planos, vendas...)."
      />

      {msg ? (
        <div
          className={`mb-4 rounded-lg px-4 py-2 text-sm ${msg.tipo === "ok" ? "bg-accent/10 text-accent" : "bg-red-500/10 text-red-300"}`}
        >
          {msg.texto}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <h2 className="mb-3 font-medium text-white">Nova modelo</h2>
          <form onSubmit={criar} className="space-y-3">
            <div>
              <Label>Nome</Label>
              <Input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Thayna" required />
            </div>
            <div>
              <Label>Cor (para reconhecer no painel)</Label>
              <div className="flex flex-wrap gap-2">
                {CORES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Cor ${c}`}
                    onClick={() => setForm({ ...form, cor: c })}
                    className={`h-7 w-7 rounded-full border-2 ${form.cor === c ? "border-white" : "border-transparent"}`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
            <Button type="submit" disabled={salvando}>
              {salvando ? "Criando..." : "Criar modelo"}
            </Button>
          </form>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {modelos.length === 0 ? (
            <Card>
              <p className="text-sm text-fg-2">Nenhuma modelo ainda. Crie a primeira ao lado e atribua os bots dela.</p>
            </Card>
          ) : null}
          {modelos.map((m) => (
            <Card key={m.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="h-4 w-4 rounded-full" style={{ background: m.cor }} />
                  <Link href={`/modelos/${m.id}`} className="text-lg font-semibold text-white hover:underline">
                    {m.nome}
                  </Link>
                  <span className="text-xs text-fg-3">{m.bots.length} bot(s)</span>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => filtrarPor(m.id)}>
                    Filtrar painel
                  </Button>
                  <Link href={`/modelos/${m.id}`}>
                    <Button variant="secondary">Visão geral</Button>
                  </Link>
                  <Button variant="danger" onClick={() => excluir(m)}>
                    Excluir
                  </Button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {m.bots.map((b) => (
                  <span key={b.id} className="flex items-center gap-2 rounded-full bg-white/5 px-3 py-1 text-xs text-fg">
                    {b.username ? `@${b.username}` : b.name}
                    {!b.isActive ? <span className="text-amber-300">pausado</span> : null}
                    <button
                      type="button"
                      title="Tirar desta modelo"
                      onClick={() => atribuir(b.id, "")}
                      className="text-fg-3 hover:text-red-300"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {m.bots.length === 0 ? <span className="text-xs text-fg-3">Nenhum bot atribuído</span> : null}
              </div>
            </Card>
          ))}
        </div>
      </div>

      <Card className="mt-6">
        <h2 className="mb-1 font-medium text-white">Bots e modelos</h2>
        <p className="mb-4 text-xs text-fg-3">
          Cada bot pertence a uma modelo. Canais, planos, mídias, fluxos e vendas do bot passam a aparecer no filtro dela.
          {semModelo.length ? ` ${semModelo.length} bot(s) ainda sem modelo.` : ""}
        </p>
        <div className="divide-y divide-white/5">
          {bots.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <div className="text-sm text-white">
                {b.username ? `@${b.username}` : b.name}
                <span className="ml-2 text-xs text-fg-3">{b.name}</span>
              </div>
              <div className="w-56">
                <Select aria-label={`Modelo do bot ${b.name}`} value={b.modeloId || ""} onChange={(e) => atribuir(b.id, e.target.value)}>
                  <option value="">— Sem modelo —</option>
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

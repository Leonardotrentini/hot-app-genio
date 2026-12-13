"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, PageHeader, Select, Stat } from "@/components/ui";
import { salvarModeloCookie } from "@/components/modelo-cookie";
import { AvisosModelo } from "@/components/avisos-modelo";

type Visao = {
  modelo: { id: string; nome: string; cor: string; notas: string | null };
  periodoDias: number;
  resumo: {
    bots: number;
    canais: number;
    membrosAtivos: number;
    leadsNovos: number;
    starts: number;
    pixGerados: number;
    vendas: number;
    receitaCents: number;
  };
  bots: {
    id: string;
    nome: string;
    username: string | null;
    ativo: boolean;
    funil: string | null;
    cofre: { status: string; titulo: string | null; erro: string | null };
    midias: { total: number; prontas: number; erro: number; processando: number };
    etapas: { publicadas: number; rascunho: number };
  }[];
  canais: { id: string; titulo: string; botId: string; pendente: boolean; membrosAtivos: number }[];
};

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const COFRE: Record<string, { txt: string; cls: string }> = {
  ok: { txt: "Cofre ok", cls: "text-[#9dff14]" },
  quebrado: { txt: "Cofre quebrado", cls: "text-red-300" },
  nao_verificado: { txt: "Cofre não verificado", cls: "text-amber-300" },
  nao_definido: { txt: "Sem cofre", cls: "text-white/40" },
};

export default function ModeloPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [dias, setDias] = useState(30);
  const [v, setV] = useState<Visao | null>(null);
  const [erro, setErro] = useState("");

  useEffect(() => {
    if (!id) return;
    fetch(`/api/modelos/${id}?dias=${dias}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Erro");
        setV(d);
        setErro("");
      })
      .catch((e) => setErro(e.message));
  }, [id, dias]);

  if (erro) return <p className="text-red-300">{erro}</p>;
  if (!v) return <p className="text-white/50">Carregando...</p>;

  const botNome = (botId: string) => {
    const b = v.bots.find((x) => x.id === botId);
    return b ? (b.username ? `@${b.username}` : b.nome) : "";
  };
  const conv = v.resumo.pixGerados ? Math.round((v.resumo.vendas / v.resumo.pixGerados) * 100) : 0;

  return (
    <div>
      <PageHeader
        title={v.modelo.nome}
        subtitle="Visão geral da modelo: bots, canais, cofres, mídias, fluxos e vendas"
        actions={
          <div className="flex items-center gap-2">
            <span className="h-4 w-4 rounded-full" style={{ background: v.modelo.cor }} />
            <div className="w-40">
              <Select aria-label="Período" value={dias} onChange={(e) => setDias(Number(e.target.value))}>
                <option value={1}>Últimas 24 h</option>
                <option value={7}>Últimos 7 dias</option>
                <option value={30}>Últimos 30 dias</option>
                <option value={90}>Últimos 90 dias</option>
              </Select>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                salvarModeloCookie(v.modelo.id);
                router.push("/");
              }}
            >
              Filtrar painel
            </Button>
            <Link href="/modelos">
              <Button variant="secondary">Modelos</Button>
            </Link>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={`Receita (${v.periodoDias}d)`} value={brl(v.resumo.receitaCents)} />
        <Stat label="Vendas" value={v.resumo.vendas} />
        <Stat label="PIX gerados" value={`${v.resumo.pixGerados} · ${conv}% pagos`} />
        <Stat label="Leads novos" value={v.resumo.leadsNovos} />
        <Stat label="Membros ativos" value={v.resumo.membrosAtivos} />
        <Stat label="Canais" value={v.resumo.canais} />
        <Stat label="Bots" value={v.resumo.bots} />
        <Stat label="/start (rastreados)" value={v.resumo.starts} />
      </div>

      <h2 className="mb-3 mt-8 text-lg font-semibold text-white">Bots</h2>
      {v.bots.length === 0 ? (
        <Card>
          <p className="text-sm text-white/60">
            Nenhum bot nesta modelo. <Link href="/modelos" className="text-[#9dff14] hover:underline">Atribuir bots</Link>
          </p>
        </Card>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {v.bots.map((b) => {
          const cofre = COFRE[b.cofre.status] || COFRE.nao_definido;
          return (
            <Card key={b.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-white">{b.username ? `@${b.username}` : b.nome}</div>
                  <div className="text-xs text-white/40">
                    {b.nome}
                    {b.funil ? ` · funil ${b.funil}` : ""}
                  </div>
                </div>
                <span className={`text-xs ${b.ativo ? "text-[#9dff14]" : "text-amber-300"}`}>{b.ativo ? "ativo" : "pausado"}</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
                <div>
                  <div className="text-xs text-white/40">Cofre</div>
                  <div className={cofre.cls} title={b.cofre.erro || b.cofre.titulo || ""}>
                    {cofre.txt}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-white/40">Mídias</div>
                  <div className="text-white">
                    {b.midias.prontas}/{b.midias.total} prontas
                    {b.midias.erro ? <span className="ml-1 text-red-300">· {b.midias.erro} erro</span> : null}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-white/40">Fluxo</div>
                  <div className="text-white">
                    {b.etapas.publicadas} etapas
                    {b.etapas.rascunho ? <span className="ml-1 text-amber-300">· {b.etapas.rascunho} rascunho</span> : null}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <h2 className="mb-3 mt-8 text-lg font-semibold text-white">Avisos</h2>
      <AvisosModelo modeloId={id} />

      <h2 className="mb-3 mt-8 text-lg font-semibold text-white">Canais</h2>
      <Card>
        {v.canais.length === 0 ? <p className="text-sm text-white/60">Nenhum canal ativo.</p> : null}
        <div className="divide-y divide-white/5">
          {v.canais.map((c) => (
            <div key={c.id} className="flex items-center justify-between py-2 text-sm">
              <div className="text-white">
                {c.titulo}
                {c.pendente ? <span className="ml-2 text-xs text-amber-300">Chat ID pendente</span> : null}
                <span className="ml-2 text-xs text-white/40">{botNome(c.botId)}</span>
              </div>
              <div className="text-white/70">{c.membrosAtivos} membros ativos</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

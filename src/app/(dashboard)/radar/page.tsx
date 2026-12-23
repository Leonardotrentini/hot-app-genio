"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Plus, Radar } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Segmented, Select, Skeleton } from "@/components/ui";
import { CadastroRapido } from "@/components/radar/cadastro-rapido";
import { Kanban } from "@/components/radar/kanban";
import { api, curto, FaixaBadge, FotoOperacao, inteiro, LinkExterno, mudarStatus, ScoreNumero, TendenciaTxt } from "@/components/radar/pecas";
import { FAIXAS, FAIXAS_PRECO, OBJETIVO_LABEL, OBJETIVOS, STATUS, STATUS_LABEL, type Status } from "@/lib/radar/config";
import { filtrar, type Filtros, type ItemLista } from "@/lib/radar/filtros";

const SEM_FILTRO: Filtros = { ordem: "score" };

export default function RadarPage() {
  const [itens, setItens] = useState<ItemLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [versao, setVersao] = useState(0);
  const [visao, setVisao] = useState<"galeria" | "kanban">("galeria");
  const [f, setF] = useState<Filtros>(SEM_FILTRO);
  const [novo, setNovo] = useState(false);

  useEffect(() => {
    let vivo = true;
    api<{ operacoes: ItemLista[] }>("/api/radar")
      .then((d) => {
        if (!vivo) return;
        setItens(d.operacoes);
        setErro("");
      })
      .catch((e: Error) => vivo && setErro(e.message));
    return () => {
      vivo = false;
    };
  }, [versao]);

  const lista = useMemo(() => filtrar(itens ?? [], f), [itens, f]);
  const nichos = useMemo(() => [...new Set((itens ?? []).flatMap((i) => (i.nicho ? [i.nicho] : [])))].sort((a, b) => a.localeCompare(b, "pt-BR")), [itens]);
  const filtrando = Object.entries(f).some(([k, v]) => k !== "ordem" && v);
  const mudar = (p: Partial<Filtros>) => setF((x) => ({ ...x, ...p }));

  async function mover(op: ItemLista, status: Status) {
    const mudou = await mudarStatus(op, status);
    if (mudou) setItens((l) => l && l.map((i) => (i.id === op.id ? { ...i, ...mudou } : i)));
  }

  const botaoNovo = (
    <Button onClick={() => setNovo(true)}>
      <Plus className="h-4 w-4" />
      Nova operação
    </Button>
  );

  return (
    <div>
      <PageHeader title="Radar" subtitle="Operações do mercado: quem modelar e com quem fazer parceria." actions={botaoNovo} />
      {novo ? <CadastroRapido onClose={() => setNovo(false)} /> : null}

      <div className="mb-5 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label="Buscar"
            placeholder="Buscar por nome, nicho, tag ou link"
            value={f.busca ?? ""}
            onChange={(e) => mudar({ busca: e.target.value })}
            className="sm:max-w-xs"
          />
          <Segmented
            value={visao}
            onChange={setVisao}
            options={[
              { value: "galeria", label: "Galeria" },
              { value: "kanban", label: "Kanban" },
            ]}
          />
          <span className="ml-auto text-xs text-fg-3 tabular-nums">{itens ? `${lista.length} de ${itens.length}` : ""}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <Filtro rotulo="Nicho" valor={f.nicho} onChange={(v) => mudar({ nicho: v })} opcoes={nichos.map((n) => [n, n])} />
          <Filtro rotulo="Objetivo" valor={f.objetivo} onChange={(v) => mudar({ objetivo: v })} opcoes={OBJETIVOS.map((o) => [o, OBJETIVO_LABEL[o]])} />
          <Filtro rotulo="Status" valor={f.status} onChange={(v) => mudar({ status: v })} opcoes={STATUS.map((s) => [s, STATUS_LABEL[s]])} />
          <Filtro
            rotulo="Score"
            valor={f.faixa}
            onChange={(v) => mudar({ faixa: v })}
            opcoes={[
              [FAIXAS[0].id, "75 ou mais"],
              [FAIXAS[1].id, "50 a 74,9"],
              [FAIXAS[2].id, "Abaixo de 50"],
              ["sem_score", "Sem score"],
            ]}
          />
          <Filtro rotulo="Preço" valor={f.preco} onChange={(v) => mudar({ preco: v })} opcoes={FAIXAS_PRECO.map((p) => [p.id, p.label])} />
          <Select aria-label="Ordenar" value={f.ordem} onChange={(e) => mudar({ ordem: e.target.value as Filtros["ordem"] })}>
            <option value="score">Maior score</option>
            <option value="crescimento">Maior crescimento</option>
            <option value="data">Mais recentes</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Chave ligado={!!f.comAnuncio} onClick={() => mudar({ comAnuncio: !f.comAnuncio })}>
            Tem anúncio ativo
          </Chave>
          <Chave ligado={!!f.comCheckout} onClick={() => mudar({ comCheckout: !f.comCheckout })}>
            Tem checkout
          </Chave>
          {filtrando ? (
            <Button variant="ghost" size="sm" onClick={() => setF({ ordem: f.ordem })}>
              Limpar filtros
            </Button>
          ) : null}
        </div>
      </div>

      {erro ? (
        <Card>
          <EmptyState title="Não deu para carregar o Radar" description={erro} action={<Button variant="secondary" onClick={() => setVersao((v) => v + 1)}>Tentar de novo</Button>} />
        </Card>
      ) : !itens ? (
        <div aria-label="Carregando" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      ) : !itens.length ? (
        <Card>
          <EmptyState
            icon={<Radar className="h-5 w-5" />}
            title="Nenhuma operação ainda"
            description="Cadastre a primeira com nome e um link. O resto você completa depois."
            action={botaoNovo}
          />
        </Card>
      ) : !lista.length ? (
        <Card>
          <EmptyState title="Nada com esses filtros" action={<Button variant="secondary" onClick={() => setF({ ordem: f.ordem })}>Limpar filtros</Button>} />
        </Card>
      ) : visao === "kanban" ? (
        <Kanban itens={lista} onMover={mover} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {lista.map((op) => (
            <CardOperacao key={op.id} op={op} />
          ))}
        </div>
      )}
    </div>
  );
}

function CardOperacao({ op }: { op: ItemLista }) {
  const s = op.scores[op.objetivo];
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <FotoOperacao nome={op.nome} url={op.fotoUrl} size={52} />
        <div className="min-w-0 flex-1">
          <Link href={`/radar/${op.id}`} className="block truncate text-lg font-semibold text-fg hover:underline">
            {op.nome}
          </Link>
          <div className="truncate text-xs text-fg-3">{op.nicho || "Sem nicho"}</div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <Badge>{STATUS_LABEL[op.status]}</Badge>
            <Badge tone="info">{OBJETIVO_LABEL[op.objetivo]}</Badge>
          </div>
        </div>
        <ScoreNumero s={s} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FaixaBadge s={s} />
        <span className="text-xs text-fg-3 tabular-nums">confiança {inteiro(s.confianca)}%</span>
      </div>
      <dl className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-sm">
        {[
          ["Seguidores", curto(op.seguidores)],
          ["Membros", curto(op.membros)],
          ["30 dias", <TendenciaTxt key="t" t={op.tendencia} />],
        ].map(([rotulo, valor]) => (
          <div key={rotulo as string} className="min-w-0">
            <dt className="text-2xs text-fg-3">{rotulo}</dt>
            <dd className="mt-0.5 font-medium text-fg tabular-nums">{valor}</dd>
          </div>
        ))}
      </dl>
      {op.links.length ? (
        <div className="mt-auto flex flex-wrap gap-1.5">
          {op.links.map((l) => (
            <LinkExterno key={l.url} tipo={l.tipo} url={l.url} />
          ))}
        </div>
      ) : (
        <p className="mt-auto text-xs text-fg-4">Sem links</p>
      )}
    </Card>
  );
}

function Filtro<T extends string>({ rotulo, valor, onChange, opcoes }: { rotulo: string; valor?: T; onChange: (v: T | undefined) => void; opcoes: [T, string][] }) {
  return (
    <Select aria-label={rotulo} value={valor ?? ""} onChange={(e) => onChange((e.target.value || undefined) as T | undefined)}>
      <option value="">{rotulo}</option>
      {opcoes.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </Select>
  );
}

function Chave({ ligado, onClick, children }: { ligado: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={ligado}
      onClick={onClick}
      className={`h-8 rounded-full border px-3 text-xs transition-colors ${ligado ? "border-accent/40 bg-accent/10 text-accent" : "border-line-strong text-fg-2 hover:bg-white/[0.05]"}`}
    >
      {children}
    </button>
  );
}

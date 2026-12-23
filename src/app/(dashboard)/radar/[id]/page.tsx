"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Pencil, Ruler } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, Select, Skeleton } from "@/components/ui";
import { toast } from "@/components/feedback";
import { ActionMenu } from "@/components/overlays";
import { usePhotoPicker } from "@/components/photo-button";
import { EditarForm, type Secao } from "@/components/radar/editar-form";
import { Historico } from "@/components/radar/historico";
import { MedicaoForm } from "@/components/radar/medicao-form";
import { api, avisarErro, curto, dataBR, Duplicados, FaixaBadge, FotoOperacao, iconeDoTipo, inteiro, itensDeStatus, LinkExterno, mudarStatus, ScoreNumero, TendenciaTxt } from "@/components/radar/pecas";
import { Prints } from "@/components/radar/prints";
import type { Ficha } from "@/components/radar/tipos";
import {
  CHECKLIST,
  CRITERIO_LABEL,
  ITENS_CHECKLIST,
  OBJETIVO_LABEL,
  OBJETIVOS,
  PERGUNTA_TESTE,
  RESPOSTA_LABEL,
  RESPOSTAS,
  STATUS_LABEL,
  TIPO_LINK_LABEL,
  type ItemChecklist,
  type Resposta,
  type TipoLink,
} from "@/lib/radar/config";
import type { Score } from "@/lib/radar/score";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function OperacaoPage() {
  const { id } = useParams<{ id: string }>();
  const [op, setOp] = useState<Ficha | null>(null);
  const [erro, setErro] = useState("");
  const [versao, setVersao] = useState(0);
  const [editando, setEditando] = useState<Secao | null>(null);
  const [medindo, setMedindo] = useState(false);
  const recarregar = () => setVersao((v) => v + 1);

  useEffect(() => {
    let vivo = true;
    api<Ficha>(`/api/radar/${id}`)
      .then((d) => {
        if (!vivo) return;
        setOp(d);
        setErro("");
      })
      .catch((e: Error) => vivo && setErro(e.message));
    return () => {
      vivo = false;
    };
  }, [id, versao]);

  const foto = usePhotoPicker({
    endpoint: `/api/radar/${id}/foto`,
    confirmText: "Ela aparece só aqui no painel.",
    onDone: (msg, ok) => {
      if (!ok) return toast.error(msg);
      toast.success("Foto atualizada");
      recarregar();
    },
  });

  const voltar = (
    <Link href="/radar" className="mb-4 inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg">
      <ArrowLeft className="h-3.5 w-3.5" /> Radar
    </Link>
  );

  if (!op) {
    return (
      <div>
        {voltar}
        {erro ? (
          <Card>
            <EmptyState title="Não deu para abrir a operação" description={erro} action={<Button variant="secondary" onClick={recarregar}>Tentar de novo</Button>} />
          </Card>
        ) : (
          <div aria-label="Carregando" className="space-y-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-40" />
            <Skeleton className="h-64" />
          </div>
        )}
      </div>
    );
  }

  async function responder(item: ItemChecklist, valor: Resposta) {
    const antes = op;
    setOp((o) => o && { ...o, [item]: valor });
    try {
      await api(`/api/radar/${id}`, "PATCH", { [item]: valor });
      recarregar();
    } catch (e) {
      setOp(antes);
      avisarErro(e);
    }
  }

  const salvo = () => {
    setEditando(null);
    setMedindo(false);
    recarregar();
  };
  const editar = (secao: Secao) => (
    <Button size="sm" variant="secondary" onClick={() => setEditando(secao)}>
      <Pencil className="h-3.5 w-3.5" /> Editar
    </Button>
  );

  return (
    <div>
      {voltar}
      {foto.input}
      {editando ? <EditarForm op={op} secao={editando} onClose={() => setEditando(null)} onSalvo={salvo} /> : null}
      {medindo ? <MedicaoForm op={op} onClose={() => setMedindo(false)} onSalvo={salvo} /> : null}

      <div className="mb-5 flex flex-wrap items-start gap-4">
        <button type="button" onClick={foto.open} disabled={foto.busy} aria-label="Trocar foto" title="Trocar foto" className="rounded-full transition-opacity hover:opacity-80">
          <FotoOperacao nome={op.nome} url={op.fotoUrl} size={72} />
        </button>
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] break-words text-white">{op.nome}</h1>
          <p className="mt-0.5 text-sm text-fg-3">{op.nicho || "Sem nicho"}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="info">{OBJETIVO_LABEL[op.objetivo]}</Badge>
            {op.tags.map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ActionMenu
            label="Mudar status"
            className="h-9 items-center gap-2 rounded-lg border border-line-strong bg-white/[0.04] px-3 text-sm text-fg hover:bg-white/[0.08]"
            trigger={
              <>
                {STATUS_LABEL[op.status]} <ChevronDown className="h-4 w-4 text-fg-3" />
              </>
            }
            items={itensDeStatus(op.status, async (s) => {
              const mudou = await mudarStatus(op, s);
              if (mudou) setOp((o) => o && { ...o, ...mudou });
            })}
          />
          <Button variant="secondary" onClick={() => setEditando("dados")}>
            <Pencil className="h-4 w-4" /> Editar
          </Button>
          <Button onClick={() => setMedindo(true)}>
            <Ruler className="h-4 w-4" /> Nova medição
          </Button>
        </div>
      </div>

      <div className="mb-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {op.links.map((l) => (
            <LinkExterno key={l.id} tipo={l.tipo} url={l.url} texto={TIPO_LINK_LABEL[l.tipo]} extra={l.observacao} />
          ))}
          <Button variant="ghost" size="sm" onClick={() => setEditando("links")}>
            <Pencil className="h-3.5 w-3.5" /> {op.links.length ? "Editar links" : "Adicionar links"}
          </Button>
        </div>
        <Duplicados lista={op.duplicados} />
      </div>

      <div className="space-y-6">
        <FunilSequencia op={op} />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {[...OBJETIVOS]
            .sort((a, b) => Number(b === op.objetivo) - Number(a === op.objetivo))
            .map((o) => (
              <CardScore key={o} s={op.scores[o]} principal={o === op.objetivo} />
            ))}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Checklist do funil" description="Só os itens verificados entram na nota de Oferta." />
            <div className="space-y-2">
              {ITENS_CHECKLIST.map((i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-fg-2">{CHECKLIST[i].label}</span>
                  <div className="w-40 shrink-0">
                    <Select aria-label={CHECKLIST[i].label} value={op[i]} onChange={(e) => responder(i, e.target.value as Resposta)}>
                      {RESPOSTAS.map((r) => (
                        <option key={r} value={r}>
                          {RESPOSTA_LABEL[r]}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Planos" actions={editar("planos")} />
            {op.planos.length ? (
              <ul className="divide-y divide-white/5">
                {op.planos.map((p, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 py-2.5">
                    <span className="min-w-0 text-sm break-words text-fg">
                      {p.nome}
                      <span className="block text-xs text-fg-3">{p.duracaoDias ? `${p.duracaoDias} dia(s)` : "Vitalício"}</span>
                    </span>
                    <span className="text-sm font-medium text-fg tabular-nums">{brl(p.precoCents)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-fg-3">Nenhum plano cadastrado.</p>
            )}
            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4 text-sm">
              <Numero rotulo="Seguidores">{curto(op.seguidores)}</Numero>
              <Numero rotulo="Membros">{curto(op.membros)}</Numero>
              <Numero rotulo="30 dias">
                <TendenciaTxt t={op.tendencia} />
              </Numero>
            </dl>
          </Card>
        </div>

        <Historico op={op} onMudou={recarregar} />

        <Card>
          <CardHeader title="Análise" actions={editar("analise")} />
          <dl className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {(
              [
                ["Gancho principal", op.gancho],
                [PERGUNTA_TESTE, op.vamosTestar],
                ["O que modelar", op.modelar],
                ["O que evitar", op.evitar],
                ["Observações", op.observacoes],
              ] as const
            ).map(([rotulo, texto]) => (
              <div key={rotulo}>
                <dt className="text-xs text-fg-3">{rotulo}</dt>
                <dd className={`mt-1 text-sm break-words whitespace-pre-line ${texto ? "text-fg" : "text-fg-4"}`}>{texto || "Ainda não preenchido"}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Prints op={op} onMudou={recarregar} />

        <p className="text-xs text-fg-4">
          Confirmado como perfil público, de pessoa adulta e sem sinal de vazamento em {dataBR(op.confirmadoEm)}, por {op.confirmadoPor}.
        </p>
      </div>
    </div>
  );
}

function Numero({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-2xs text-fg-3">{rotulo}</dt>
      <dd className="mt-0.5 font-medium text-fg tabular-nums">{children}</dd>
    </div>
  );
}

const ETAPAS: { nome: string; tipos: TipoLink[]; item?: ItemChecklist }[] = [
  { nome: "Rede / Anúncio", tipos: ["INSTAGRAM", "TIKTOK", "X", "OUTRA_REDE", "PAGINA_ANUNCIOS"] },
  { nome: "LP", tipos: ["LP"], item: "temLp" },
  { nome: "Bot / Canal", tipos: ["BOT", "CANAL_TELEGRAM"], item: "temPrevias" },
  { nome: "Checkout", tipos: ["CHECKOUT"] },
];

function FunilSequencia({ op }: { op: Ficha }) {
  return (
    <Card>
      <CardHeader title="Funil" description="Etapas apagadas ainda não foram encontradas." />
      <ol className="flex flex-col gap-2 md:flex-row md:items-stretch">
        {ETAPAS.map((e, i) => {
          const links = op.links.filter((l) => e.tipos.includes(l.tipo));
          const achou = links.length > 0 || (e.item && op[e.item] === "SIM");
          return (
            <Fragment key={e.nome}>
              {i ? <ChevronRight aria-hidden className="h-4 w-4 shrink-0 rotate-90 self-center text-fg-4 md:rotate-0" /> : null}
              <li className={`flex-1 rounded-xl border p-3 ${achou ? "border-accent/30 bg-accent/[0.05]" : "border-dashed border-line opacity-50"}`}>
                <div className="text-sm font-medium text-fg">{e.nome}</div>
                {links.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {links.map((l) => (
                      <LinkExterno key={l.id} tipo={l.tipo} url={l.url} />
                    ))}
                  </div>
                ) : (
                  <div className="mt-2 flex h-9 items-center gap-2 text-xs text-fg-3">
                    {iconeDoTipo(e.tipos[0])} {achou ? "Existe, sem link cadastrado" : "Não encontrada"}
                  </div>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </Card>
  );
}

function CardScore({ s, principal }: { s: Score; principal: boolean }) {
  return (
    <Card className={principal ? "border-accent/40!" : "opacity-80"}>
      <div className="mb-5 flex items-center gap-4">
        <ScoreNumero s={s} grande={principal} />
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-fg">
            {OBJETIVO_LABEL[s.objetivo]} {principal ? <span className="text-xs font-normal text-accent">objetivo escolhido</span> : null}
          </h2>
          <div className="mt-1.5">
            <FaixaBadge s={s} />
          </div>
          <div className="mt-1 text-xs text-fg-3 tabular-nums">Confiança {inteiro(s.confianca)}%</div>
        </div>
      </div>
      <ul className="space-y-3">
        {s.criterios.map((c) => (
          <li key={c.criterio}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="text-fg-2">
                {CRITERIO_LABEL[c.criterio]} <span className="text-2xs text-fg-4">peso {c.peso}</span>
              </span>
              <span className={`font-medium tabular-nums ${c.nota == null ? "text-fg-4" : "text-fg"}`}>{c.nota == null ? "não sei" : inteiro(c.nota)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full rounded-full bg-accent" style={{ width: `${c.nota ?? 0}%` }} />
            </div>
            <p className="mt-1 text-xs text-fg-3">{c.motivo}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

"use client";

/** Blocos da tela Insights do fluxo. Todos os números vêm prontos de painelFluxo (src/lib/flow-insights.ts). */
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, ChevronDown, FileText, Film, Image as ImageIcon, TriangleAlert } from "lucide-react";
import { Badge, Card, Segmented, Skeleton } from "@/components/ui";
import { Sheet } from "@/components/overlays";
import { usePreviaFlutuante } from "@/components/previa-flutuante";
import { brl, Delta, MiniBar, pctTxt } from "@/components/insights-ui";
import { atrasoTxt, BLOQUEIO_ALTO_PCT, ENTRADA, MIN_LEADS, pct, type Linha, type Status } from "@/lib/flow-jornada";
import type { ListaDeLeads, Painel } from "@/lib/flow-insights";

/** Lista aberta no painel lateral. */
export type Lista = { lista: string; titulo: string; linha?: Linha };
type Abrir = (l: Lista) => void;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const hora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function Secao({ titulo, descricao, children, lado }: { titulo: string; descricao?: ReactNode; children: ReactNode; lado?: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">{titulo}</h2>
          {descricao ? <p className="text-xs text-fg-3">{descricao}</p> : null}
        </div>
        {lado}
      </div>
      {children}
    </section>
  );
}

// ───────────────────────── Funil ─────────────────────────

function Bloco({ rotulo, n, sub, delta, nota, onClick }: { rotulo: string; n: number; sub?: string; delta?: ReactNode; nota?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-w-0 flex-1 flex-col items-start rounded-[var(--radius-card)] border border-line bg-surface p-4 text-left shadow-[var(--shadow-card)] transition-colors hover:border-line-strong hover:bg-surface-2"
    >
      <div className="text-xs text-fg-2">{rotulo}</div>
      <div className="mt-2 text-[2.5rem] leading-none font-semibold tracking-[-0.03em] text-white">{n}</div>
      <div className="mt-2 text-xs text-fg-2">{sub}</div>
      {delta}
      {nota ? <div className="mt-1 text-2xs text-fg-3">{nota}</div> : null}
    </button>
  );
}

export function FunilPrincipal({ d, abrir }: { d: Painel; abrir: Abrir }) {
  const f = d.funil;
  const a = d.anterior;
  const sobre = (n: number, base: number, nome: string) => (base ? `${pctTxt(pct(n, base))} ${nome}` : "—");
  const blocos = [
    { rotulo: "Entraram", n: f.entraram, sub: "deram /start no período", antes: a?.entraram, lista: "todos" },
    {
      rotulo: "Viram a oferta",
      n: f.viram,
      sub: sobre(f.viram, f.entraram, "de quem entrou"),
      antes: a?.viram ?? undefined,
      lista: "viram",
      nota: f.ofertaIncompleta
        ? `${plural(f.ofertaIncompleta, "lead recebeu", "leads receberam")} etapas já apagadas do fluxo: não dá para saber se tinham os planos.`
        : f.ofertaPorBotao
          ? `${f.ofertaPorBotao} pelo botão de planos`
          : undefined,
    },
    { rotulo: "Geraram Pix", n: f.geraramPix, sub: sobre(f.geraramPix, f.viram, "de quem viu"), antes: a?.geraramPix, lista: "geraram" },
    { rotulo: "Pagaram", n: f.pagaram, sub: `${sobre(f.pagaram, f.geraramPix, "de quem gerou Pix")} · ${brl(f.receitaCents)}`, antes: a?.pagaram, lista: "pagaram" },
  ];
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
      {blocos.map((b, i) => (
        <div key={b.rotulo} className="contents">
          {i ? (
            <div className="flex shrink-0 items-center justify-center gap-3 lg:w-32 lg:flex-col lg:gap-1">
              <ArrowRight aria-hidden className="hidden h-5 w-5 text-fg-3 lg:block" />
              <ArrowDown aria-hidden className="h-5 w-5 text-fg-3 lg:hidden" />
              <div className="text-center text-xs">
                <div className={f.entre[i - 1].sairam ? "font-medium text-red-300" : "text-fg-3"}>{plural(f.entre[i - 1].sairam, "bloqueou", "bloquearam")}</div>
                {i === 2 ? (
                  <>
                    <div className="text-2xs text-fg-2" title="Não bloquearam nem geraram Pix, e não tocam em botão nem escrevem há 24 h ou mais">
                      {plural(f.entre[1].parados, "parou de interagir", "pararam de interagir")}
                    </div>
                    <div className="text-2xs text-fg-2" title="Não geraram Pix, mas tocaram em botão ou escreveram nas últimas 24 h">
                      {plural(f.entre[1].ativos, "segue ativo", "seguem ativos")}
                    </div>
                  </>
                ) : f.entre[i - 1].ficaram ? (
                  <div className="text-2xs text-fg-3" title="Não bloquearam o bot, mas não avançaram até agora">
                    {plural(f.entre[i - 1].ficaram, "não avançou", "não avançaram")}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
          <Bloco rotulo={b.rotulo} n={b.n} sub={b.sub} nota={b.nota} delta={a ? <Delta atual={b.n} anterior={b.antes} /> : null} onClick={() => abrir({ lista: b.lista, titulo: b.rotulo })} />
        </div>
      ))}
    </div>
  );
}

// ───────────────────────── Onde estão os leads ─────────────────────────

/** Ordem da barra (de quem comprou a quem saiu): vizinhos com cores que também se separam no daltonismo. */
const STATUS_INFO: { s: Status; label: string; cor: string }[] = [
  { s: "comprou", label: "Comprou", cor: "#199e70" },
  { s: "pix", label: "Pix pendente ou em recuperação", cor: "#c98500" },
  { s: "cadencia_ativo", label: "Na cadência, ativo", cor: "#8fbdf2" },
  { s: "cadencia_parado", label: "Na cadência, sem interagir", cor: "#3987e5" },
  { s: "terminou", label: "Terminou a cadência", cor: "#6b6b75" },
  { s: "bloqueou", label: "Bloqueou", cor: "#e5484d" },
];

export function BarraStatus({ d, abrir }: { d: Painel; abrir: Abrir }) {
  const itens = STATUS_INFO.map((i) => ({ ...i, ...d.status.find((x) => x.status === i.s)! }));
  const compraramESairam = d.cadencia.total.sairam - (itens.find((i) => i.s === "bloqueou")?.leads ?? 0);
  return (
    <Card>
      <div className="flex h-7 gap-[2px] overflow-hidden rounded-md">
        {itens.map((i) =>
          i.leads ? (
            <button
              key={i.s}
              type="button"
              tabIndex={-1}
              aria-hidden
              title={`${i.label}: ${i.leads} (${pctTxt(i.pct)})`}
              onClick={() => abrir({ lista: `status:${i.s}`, titulo: i.label })}
              className="h-full min-w-[4px] transition-opacity hover:opacity-80"
              style={{ flex: `${i.leads} 0 0`, background: i.cor }}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
        {itens.map((i) => (
          <li key={i.s}>
            <button type="button" disabled={!i.leads} onClick={() => abrir({ lista: `status:${i.s}`, titulo: i.label })} className="flex items-center gap-2 text-sm text-fg-2 enabled:hover:text-white disabled:opacity-60">
              <span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.cor }} />
              {i.label}
              <span className="font-semibold text-white tabular-nums">{i.leads}</span>
              <span className="text-xs text-fg-3 tabular-nums">{pctTxt(i.pct)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-fg-3">Ativo = tocou em botão ou escreveu nas últimas 24 h.</p>
      {compraramESairam > 0 ? (
        <p className="mt-3 text-xs text-fg-3">
          Bloqueios no total: {d.cadencia.total.sairam}. {plural(compraramESairam, "deles já tinha comprado e conta", "deles já tinham comprado e contam")} em &quot;Comprou&quot;.
        </p>
      ) : null}
    </Card>
  );
}

export function MaiorVazamento({ d, abrir }: { d: Painel; abrir: Abrir }) {
  const v = d.vazamento;
  if (v.situacao !== "ok") {
    return (
      <Card className="!py-4">
        <p className="text-sm text-fg-2">
          <span className="font-medium text-white">Maior vazamento: </span>
          {v.situacao === "poucos" ? `ainda não dá para dizer. Nenhuma etapa alcançou ${MIN_LEADS} leads neste período.` : `nenhum bloqueio nas etapas com ${MIN_LEADS} leads ou mais.`}
        </p>
      </Card>
    );
  }
  const linha = d.cadencia.linhas.find((l) => l.id === v.id);
  return (
    <button
      type="button"
      onClick={() => abrir({ lista: `sairam:${v.id}`, titulo: v.nome || "", linha })}
      className="flex w-full items-center gap-3 rounded-[var(--radius-card)] border border-red-400/25 bg-red-500/[0.07] px-5 py-4 text-left transition-colors hover:bg-red-500/[0.12]"
    >
      <TriangleAlert aria-hidden className="h-5 w-5 shrink-0 text-red-300" />
      <span>
        <span className="block text-xs text-red-300">Maior vazamento</span>
        <span className="text-lg font-semibold text-white">
          {v.nome} perdeu {v.sairam} de {v.chegaram} ({v.pct}%).
        </span>
      </span>
    </button>
  );
}

// ───────────────────────── Cadência ─────────────────────────

const GRUPO: Record<string, string> = {
  start: "Início (/start)",
  apos_start: "Depois do /start",
  sem_compra: "Sem compra",
  apos_compra: "Depois da compra",
  vencendo: "Acesso vencendo",
  vencido: "Acesso vencido",
};

function Miniatura({ midia }: { midia: NonNullable<Linha["midia"]> }) {
  const [falhou, setFalhou] = useState(false);
  const Icone = midia.tipo === "video" ? Film : midia.tipo === "photo" ? ImageIcon : FileText;
  return (
    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-white/[0.04] text-fg-3">
      <Icone aria-hidden className="h-4 w-4" strokeWidth={1.5} />
      {!falhou && (midia.tipo === "video" || midia.tipo === "photo") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/media/${midia.id}/${midia.tipo === "video" ? "miniatura" : "preview"}`}
          alt=""
          loading="lazy"
          onError={() => setFalhou(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
    </span>
  );
}

function LinhaEtapa({ l, base, vazamento, interacao, abrir, previa }: { l: Linha; base: number; vazamento: boolean; interacao: boolean; abrir: Abrir; previa: ReturnType<typeof usePreviaFlutuante>["eventos"] }) {
  const alto = (l.sairamPct ?? 0) >= BLOQUEIO_ALTO_PCT;
  const traco = <span className="text-fg-4">—</span>;
  const titulo = l.id === ENTRADA ? "Entrada (/start)" : `${GRUPO[l.gatilho]} · ${atrasoTxt(l)}`;
  const nome = l.apagada ? "Etapa apagada do fluxo" : l.texto || "(sem texto)";
  return (
    <tr
      onClick={() => abrir({ lista: `${l.sairam ? "sairam" : l.chegaram ? "chegaram" : "caminho"}:${l.id}`, titulo, linha: l })}
      className={`cursor-pointer transition-colors ${alto ? "bg-red-500/[0.08] hover:bg-red-500/[0.14]" : "hover:bg-white/[0.03]"} ${l.ativa ? "" : "opacity-70"}`}
    >
      <td className={`border-l-[3px] px-4 py-2.5 whitespace-nowrap text-fg-2 ${vazamento ? "border-red-400" : "border-transparent"}`}>
        {l.id === ENTRADA ? "ao entrar" : `${l.apagada ? "≈ " : ""}${atrasoTxt(l)}`}
      </td>
      <td className="px-2 py-2.5">
        <div className="flex max-w-[380px] items-center gap-3">
          {l.midia ? (
            <span {...previa(l.midia)}>
              <Miniatura midia={l.midia} />
            </span>
          ) : null}
          <div className="min-w-0">
            <button type="button" className="block max-w-full truncate text-left text-fg hover:underline" title={nome}>
              {nome}
            </button>
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-fg-3">
              {l.temPlanos ? <span>mostra os planos</span> : null}
              {!l.ativa && !l.apagada ? <span>desligada</span> : null}
              {vazamento ? <Badge tone="danger">maior vazamento</Badge> : null}
            </div>
          </div>
        </div>
      </td>
      <td className="px-2 py-2.5 text-right text-white tabular-nums">
        {l.chegaram || traco}
        <MiniBar v={l.chegaram} max={base} cor="var(--color-fg-3)" />
      </td>
      {interacao ? (
        <>
          <td className="px-2 py-2.5 text-right text-fg-2 tabular-nums">
            {l.interagiram ? (
              <>
                {l.interagiram} <span className="text-2xs opacity-80">({pctTxt(l.interagiramPct)})</span>
              </>
            ) : (
              traco
            )}
          </td>
          <td className="px-2 py-2.5 text-right text-fg-2 tabular-nums">{l.pararam || traco}</td>
        </>
      ) : null}
      <td className={`px-2 py-2.5 text-right tabular-nums ${alto ? "font-medium text-red-300" : "text-fg-2"}`}>
        {l.sairam ? (
          <>
            {l.sairam} <span className="text-2xs opacity-80">({pctTxt(l.sairamPct)})</span>
          </>
        ) : (
          traco
        )}
      </td>
      <td className="px-2 py-2.5 text-right text-white tabular-nums">{l.pix || traco}</td>
      <td className="px-2 py-2.5 text-right text-white tabular-nums">{l.vendas || traco}</td>
      <td className="px-2 py-2.5 text-right text-fg tabular-nums">{l.receitaCents ? brl(l.receitaCents) : traco}</td>
      <td className="px-4 py-2.5 text-right text-fg-2 tabular-nums">{l.aCaminho || traco}</td>
    </tr>
  );
}

const alcancada = (l: Linha) => l.id === ENTRADA || Boolean(l.chegaram || l.sairam || l.pix || l.vendas);

export function Cadencia({ d, abrir }: { d: Painel; abrir: Abrir }) {
  const { eventos, previa } = usePreviaFlutuante();
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const comBot = d.bots.length > 1;
  const interacao = d.aba === "novos";
  const grupos = new Map<string, { chave: string; titulo: string; feitas: Linha[]; futuras: Linha[] }>();
  for (const l of d.cadencia.linhas) {
    const chave = l.id === ENTRADA && comBot ? ENTRADA : `${comBot ? l.botId : ""}|${l.gatilho}`;
    const titulo = chave === ENTRADA ? "Entrada, todos os bots" : `${comBot ? `${l.bot} · ` : ""}${GRUPO[l.gatilho] ?? l.gatilho}`;
    const g = grupos.get(chave) ?? { chave, titulo, feitas: [], futuras: [] };
    grupos.set(chave, g);
    if (alcancada(l)) g.feitas.push(l);
    else if (l.ativa) g.futuras.push(l);
  }
  // com vários bots, os que não alcançaram ninguém nem têm ninguém a caminho só ocupariam espaço
  const visiveis = [...grupos.values()].filter((g) => g.feitas.length || g.futuras.some((l) => l.aCaminho) || (!comBot && g.futuras.length));
  const t = d.cadencia.total;
  if (!visiveis.length) {
    return (
      <Card>
        <p className="text-sm text-fg-2">Nenhuma mensagem neste período.</p>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {previa}
      {visiveis.map((g) => {
        const aberto = Boolean(abertos[g.chave]);
        const aCaminho = g.futuras.reduce((s, l) => s + l.aCaminho, 0);
        const linha = (l: Linha) => <LinhaEtapa key={l.id} l={l} base={d.funil.entraram} vazamento={l.id === d.vazamento.id} interacao={interacao} abrir={abrir} previa={eventos} />;
        return (
          <Card key={g.chave} flush>
            <h3 className="border-b border-line px-4 py-3 text-sm font-medium text-white">{g.titulo}</h3>
            <div className="overflow-x-auto">
              <table className={`w-full text-sm ${interacao ? "min-w-[1080px]" : "min-w-[860px]"}`}>
                <thead className="text-left text-xs text-fg-3">
                  <tr>
                    <th className="w-28 px-4 py-2 font-normal">Quando</th>
                    <th className="px-2 py-2 font-normal">Mensagem</th>
                    <th className="w-32 px-2 py-2 text-right font-normal">Chegaram</th>
                    {interacao ? (
                      <>
                        <th className="w-28 px-2 py-2 text-right font-normal">Interagiram</th>
                        <th className="w-28 px-2 py-2 text-right font-normal">Pararam de interagir aqui</th>
                      </>
                    ) : null}
                    <th className="w-28 px-2 py-2 text-right font-normal">Bloquearam aqui</th>
                    <th className="w-16 px-2 py-2 text-right font-normal">Pix</th>
                    <th className="w-16 px-2 py-2 text-right font-normal">Vendas</th>
                    <th className="w-28 px-2 py-2 text-right font-normal">Receita</th>
                    <th className="w-24 px-4 py-2 text-right font-normal">A caminho</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {g.feitas.map(linha)}
                  {g.futuras.length ? (
                    <tr>
                      <td colSpan={interacao ? 10 : 8} className="p-0">
                        <button
                          type="button"
                          aria-expanded={aberto}
                          onClick={() => setAbertos((a) => ({ ...a, [g.chave]: !aberto }))}
                          className="flex w-full items-center gap-2 px-4 py-3 text-left text-xs text-fg-2 hover:bg-white/[0.03] hover:text-white"
                        >
                          <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${aberto ? "" : "-rotate-90"}`} />
                          {plural(g.futuras.length, "próxima etapa", "próximas etapas")} — {plural(aCaminho, "lead", "leads")} a caminho
                        </button>
                      </td>
                    </tr>
                  ) : null}
                  {aberto ? g.futuras.map(linha) : null}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
      <p className="text-xs text-fg-2">
        Total: {interacao ? `${t.pararam} pararam de interagir · ` : ""}
        {t.sairam} bloquearam · {t.pix} com Pix · {plural(t.vendas, "pagou", "pagaram")} · {brl(t.receitaCents)} · {t.aCaminho} a caminho.
        {d.cadencia.fora.sairam || (interacao && d.cadencia.fora.pararam) || d.cadencia.fora.pix || d.cadencia.fora.vendas || d.cadencia.fora.aCaminho
          ? ` Fora das mensagens acima: ${interacao ? `${d.cadencia.fora.pararam} pararam de interagir, ` : ""}${d.cadencia.fora.sairam} bloquearam, ${d.cadencia.fora.pix} com Pix, ${d.cadencia.fora.vendas} pagaram, ${d.cadencia.fora.aCaminho} a caminho.`
          : ""}
      </p>
    </div>
  );
}

// ───────────────────────── Recuperação de Pix ─────────────────────────

export function RecuperacaoPix({ d }: { d: Painel }) {
  const r = d.recuperacao;
  const min = (m: number) => atrasoTxt({ atrasoMinutos: m });
  const linhas: { nome: string; n: number; pagaram?: number }[] = [
    { nome: "Geraram Pix", n: r.leads, pagaram: r.pagaramSemMensagem },
    ...r.lembretes.map((m) => ({ nome: `Receberam o lembrete de ${min(m.delayMinutes)}`, n: m.receberam, pagaram: m.pagaram })),
    { nome: "Deixaram um Pix vencer", n: r.venceram },
    ...r.ofertas.map((m, i) => ({ nome: `Receberam a oferta ${i + 1} (${m.delayMinutes ? `${min(m.delayMinutes)} depois de vencer` : "ao vencer"})`, n: m.receberam, pagaram: m.pagaram })),
    { nome: "Pagaram", n: r.pagaram },
  ];
  if (!r.leads) {
    return (
      <Card>
        <p className="text-sm text-fg-2">Ninguém que entrou neste período gerou Pix.</p>
      </Card>
    );
  }
  return (
    <Card>
      <p className="mb-4 text-sm text-fg-2">
        <span className="font-semibold text-white">{pctTxt(r.taxaPagamento)}</span> dos Pix foram pagos ({r.pixPagos} de {r.pix}, de {plural(r.leads, "lead", "leads")}).
      </p>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-fg-3">
          <tr>
            <th className="pb-2 font-normal">Passo</th>
            <th className="w-1/3 pb-2 font-normal">Leads</th>
            <th className="w-32 pb-2 text-right font-normal" title="A última mensagem recebida antes do pagamento foi esta">
              Pagaram depois
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {linhas.map((l) => (
            <tr key={l.nome}>
              <td className="py-2 pr-3 text-fg">{l.nome}</td>
              <td className="py-2">
                <div className="flex items-center gap-3">
                  <span className="w-8 text-right text-white tabular-nums">{l.n}</span>
                  <div className="h-2 flex-1 rounded bg-white/5">
                    <div className="h-2 rounded bg-fg-3" style={{ width: `${(l.n / r.leads) * 100}%` }} />
                  </div>
                </div>
              </td>
              <td className="py-2 text-right text-fg-2 tabular-nums">{l.pagaram ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ───────────────────────── Lista de leads ─────────────────────────

export function ListaLeads({ aberta, filtro, onClose, trocar }: { aberta: Lista | null; filtro: string; onClose: () => void; trocar: Abrir }) {
  const [res, setRes] = useState<{ chave: string; d?: ListaDeLeads; erro?: string } | null>(null);
  const chave = aberta ? `${filtro}&lista=${encodeURIComponent(aberta.lista)}` : "";
  useEffect(() => {
    if (!chave) return;
    const c = new AbortController();
    fetch(`/api/flow-insights/leads?${chave}`, { signal: c.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        setRes(r.ok && d ? { chave, d } : { chave, erro: d?.error || "Não deu para carregar a lista" });
      })
      .catch(() => c.signal.aborted || setRes({ chave, erro: "Sem conexão com o painel" }));
    return () => c.abort();
  }, [chave]);

  const atual = res?.chave === chave ? res : null;
  const l = aberta?.linha;
  const [tipo, alvo] = (aberta?.lista || "").split(":");
  const abas = l
    ? ([
        ["chegaram", `Chegaram ${l.chegaram}`, l.chegaram],
        // na aba Clientes estas duas não aparecem na tabela
        ...(filtro.includes("aba=clientes")
          ? []
          : ([
              ["interagiram", `Interagiram ${l.interagiram}`, l.interagiram],
              ["pararam", `Pararam ${l.pararam}`, l.pararam],
            ] as const)),
        ["sairam", `Bloquearam ${l.sairam}`, l.sairam],
        ["pix", `Pix ${l.pix}`, l.pix],
        ["vendas", `Pagaram ${l.vendas}`, l.vendas],
        ["caminho", `A caminho ${l.aCaminho}`, l.aCaminho],
      ] as const)
    : [];
  return (
    <Sheet
      open={Boolean(aberta)}
      onClose={onClose}
      width={640}
      title={aberta?.titulo || ""}
      description={atual?.d ? `${plural(atual.d.total, "lead", "leads")}${atual.d.total > atual.d.leads.length ? `, mostrando os ${atual.d.leads.length} mais recentes` : ""}` : undefined}
    >
      {l?.texto && l.id !== ENTRADA ? <p className="mb-4 max-h-40 overflow-y-auto text-xs whitespace-pre-wrap text-fg-2">{l.texto}</p> : null}
      {l ? (
        <div className="mb-4 overflow-x-auto">
          <Segmented
            value={tipo}
            onChange={(v) => trocar({ ...aberta!, lista: `${v}:${alvo}` })}
            options={abas.filter(([v, , n]) => n > 0 || v === tipo).map(([value, label]) => ({ value, label }))}
          />
        </div>
      ) : null}
      {atual?.erro ? <p className="text-sm text-red-300">{atual.erro}</p> : null}
      {!atual ? (
        <div className="space-y-2" aria-label="Carregando">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : null}
      {atual?.d && !atual.d.leads.length ? <p className="text-sm text-fg-3">Ninguém nesta lista.</p> : null}
      <ul className="divide-y divide-white/5">
        {atual?.d?.leads.map((p) => {
          const s = STATUS_INFO.find((x) => x.s === p.status)!;
          return (
            <li key={p.id} className="flex items-start justify-between gap-4 py-3 text-sm">
              <div className="min-w-0">
                <div className="truncate text-white">
                  {p.nome || p.userId} {p.username ? <span className="text-fg-3">@{p.username}</span> : null}
                </div>
                <div className="mt-0.5 text-xs text-fg-3">
                  {p.bot ? `${p.bot} · ` : ""}entrou {hora(p.entrouEm)}
                </div>
                <div className="mt-0.5 truncate text-xs text-fg-2">
                  {p.ultimaMensagem ? `Última: ${p.ultimaMensagem} (${hora(p.ultimaEm!)})` : "Não recebeu nenhuma etapa"}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5 text-xs">
                <span className="flex items-center gap-1.5 text-fg-2">
                  <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: s.cor }} />
                  {p.status === "pix" ? "Pix pendente" : s.label}
                </span>
                {p.conversaId ? (
                  <Link href={`/conversations?id=${p.conversaId}`} className="text-accent hover:underline">
                    Abrir conversa
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

export function EsqueletoPainel() {
  return (
    <div role="status" aria-label="Carregando os números">
      <div className="grid gap-3 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-32 w-full" />
        ))}
      </div>
      <Skeleton className="mt-6 h-24 w-full" />
      <Skeleton className="mt-6 h-72 w-full" />
    </div>
  );
}

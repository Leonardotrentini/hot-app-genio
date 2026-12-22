"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button, Card, Input, PageHeader, Segmented, Select } from "@/components/ui";
import { Barras, brl, pctTxt } from "@/components/insights-ui";
import { BarraStatus, Cadencia, EsqueletoPainel, FunilPrincipal, ListaLeads, MaiorVazamento, RecuperacaoPix, Secao, type Lista } from "@/components/insights-fluxo";
import type { NomePeriodo, Painel } from "@/lib/flow-insights";

type BotOpt = { id: string; name: string; username: string | null };

const ATUALIZAR_MS = 60_000;
const OPCOES: { value: NomePeriodo; label: string }[] = [
  { value: "hoje", label: "Hoje" },
  { value: "ontem", label: "Ontem" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
  { value: "datas", label: "Datas" },
];

const diaBrasilia = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/** Data completa e plausível (o campo entrega "0002-12-01" enquanto o ano está sendo digitado). */
const dataOk = (d: string) => /^20\d{2}-\d{2}-\d{2}$/.test(d);
const problemaDasDatas = (de: string, ate: string) =>
  !dataOk(de) || !dataOk(ate) ? "Escolha as duas datas." : de > ate ? "A data inicial precisa ser antes da final." : "";

/** O link é a única fonte do filtro. Aceita também os links antigos (?dias=30, ?dias=custom&desde=…). */
function lerFiltro(p: URLSearchParams) {
  const pedido = p.get("periodo") as NomePeriodo | null;
  const dias = p.get("dias");
  const antigo: NomePeriodo = p.get("desde") ? "datas" : dias === "7" ? "7d" : dias === "30" || dias === "90" ? "30d" : "hoje";
  return {
    botId: p.get("botId") || "",
    periodo: pedido && OPCOES.some((o) => o.value === pedido) ? pedido : antigo,
    desde: p.get("desde") || "",
    ate: p.get("ate") || p.get("desde") || "",
    testes: p.get("testes") === "1",
    aba: p.get("aba") === "clientes" ? ("clientes" as const) : ("novos" as const),
  };
}
type Filtro = ReturnType<typeof lerFiltro>;

function paraLink(f: Filtro) {
  const q = new URLSearchParams();
  if (f.botId) q.set("botId", f.botId);
  q.set("periodo", f.periodo);
  if (f.periodo === "datas") {
    q.set("desde", f.desde);
    q.set("ate", f.ate);
  }
  if (f.testes) q.set("testes", "1");
  if (f.aba === "clientes") q.set("aba", "clientes");
  return q.toString();
}

/** Rascunho das datas: só vai para o link (e busca) quando as duas estão completas. */
function CampoDatas({ desde, ate, aplicar }: { desde: string; ate: string; aplicar: (de: string, ate: string) => void }) {
  const [de, setDe] = useState(desde);
  const [fim, setFim] = useState(ate);
  const problema = problemaDasDatas(de, fim);
  const mudou = de !== desde || fim !== ate;
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problema) aplicar(de, fim);
      }}
    >
      <Input type="date" aria-label="De" value={de} max="2099-12-31" onChange={(e) => setDe(e.target.value)} className="!w-40" />
      <span className="text-xs text-fg-3">até</span>
      <Input type="date" aria-label="Até" value={fim} max="2099-12-31" onChange={(e) => setFim(e.target.value)} className="!w-40" />
      <Button type="submit" size="sm" variant="secondary" disabled={Boolean(problema) || !mudou}>
        Aplicar
      </Button>
      {problema ? <span className="text-xs text-amber-300">{problema}</span> : null}
    </form>
  );
}

function InsightsFluxo() {
  const params = useSearchParams();
  const f = lerFiltro(params);
  const chave = paraLink(f);
  const problema = f.periodo === "datas" ? problemaDasDatas(f.desde, f.ate) : "";

  const [bots, setBots] = useState<BotOpt[]>([]);
  const [res, setRes] = useState<{ chave: string; d: Painel } | null>(null);
  const [erro, setErro] = useState<{ chave: string; texto: string } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [agora, setAgora] = useState(() => Date.now());
  const [lista, setLista] = useState<Lista | null>(null);

  const mudar = (m: Partial<Filtro>) => {
    setLista(null);
    window.history.replaceState(null, "", `?${paraLink({ ...f, ...m })}`);
  };

  useEffect(() => {
    fetch("/api/bots")
      .then((r) => r.json())
      .then((b) => setBots(Array.isArray(b) ? b : []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (problema) return;
    const c = new AbortController();
    fetch(`/api/flow-insights?${chave}`, { signal: c.signal })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok || !d) throw new Error(d?.error || `O painel respondeu com erro ${r.status}`);
        setRes({ chave, d });
        setErro(null);
        setAgora(Date.now());
      })
      .catch((e) => {
        if (!c.signal.aborted) setErro({ chave, texto: e instanceof TypeError ? "Sem conexão com o painel." : e instanceof Error ? e.message : String(e) });
      });
    return () => c.abort();
  }, [chave, problema, tentativa]);

  // com o dia correndo, busca de novo a cada minuto (só com a aba do navegador à vista)
  const aoVivo = res?.chave === chave && res.d.periodo.incluiHoje;
  useEffect(() => {
    const t = setInterval(() => {
      setAgora(Date.now());
      if (aoVivo && !document.hidden) setTentativa((n) => n + 1);
    }, ATUALIZAR_MS);
    return () => clearInterval(t);
  }, [aoVivo]);

  const falhou = erro?.chave === chave ? erro.texto : "";
  const d = res && !problema ? res.d : null;
  const antigos = Boolean(res && res.chave !== chave);
  const carregando = !problema && !falhou && (!res || antigos);
  // números de outro filtro não ficam na tela com o nome deste
  const mostrar = d && !antigos ? d : null;
  const minutos = mostrar ? Math.max(0, Math.floor((agora - new Date(mostrar.atualizadoEm).getTime()) / 60000)) : null;
  const variosDias = (mostrar?.periodo.dias ?? 1) > 1;

  function escolherPeriodo(periodo: NomePeriodo) {
    if (periodo !== "datas") return mudar({ periodo });
    // abre já com as datas do período que estava na tela
    const p = mostrar?.periodo;
    const hoje = diaBrasilia(new Date());
    mudar({ periodo, desde: p ? diaBrasilia(new Date(p.desde)) : hoje, ate: p ? diaBrasilia(new Date(p.ate)) : hoje });
  }

  return (
    <div>
      <PageHeader title="Insights do fluxo" subtitle="Quem entrou no período, em qual mensagem parou e onde o fluxo perde gente." />

      <Card className="mb-6 !p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <Select value={f.botId} onChange={(e) => mudar({ botId: e.target.value })} aria-label="Bot" className="!w-60">
            <option value="">Todos os bots</option>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.username ? `@${b.username}` : b.name}
              </option>
            ))}
          </Select>
          <Segmented value={f.periodo} onChange={escolherPeriodo} options={OPCOES} />
          {f.periodo === "datas" ? <CampoDatas key={`${f.desde}|${f.ate}`} desde={f.desde} ate={f.ate} aplicar={(desde, ate) => mudar({ desde, ate })} /> : null}
          <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
            <input type="checkbox" checked={!f.testes} onChange={(e) => mudar({ testes: !e.target.checked })} className="accent-[var(--color-accent)]" />
            Excluir testes
          </label>
          <div className="ml-auto flex items-center gap-2 text-xs text-fg-3" aria-live="polite">
            {carregando ? "Carregando…" : minutos == null ? null : minutos === 0 ? "Atualizado agora" : `Atualizado há ${minutos} min`}
            <button
              type="button"
              aria-label="Atualizar agora"
              title="Atualizar agora"
              onClick={() => {
                setErro(null);
                setTentativa((n) => n + 1);
              }}
              className="rounded-md p-1.5 hover:bg-white/[0.06] hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${carregando ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
        {mostrar && !f.testes && !mostrar.testesConfigurados ? (
          <p className="mt-3 text-xs text-amber-300">Nenhum ID de teste cadastrado (variável INSIGHTS_TEST_IDS): os testes ainda entram na conta.</p>
        ) : null}
      </Card>

      {falhou ? (
        <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-red-400/20 bg-red-500/10 px-5 py-4 text-sm text-red-200">
          <span>
            Não deu para {mostrar ? "atualizar" : "carregar"} os números. {falhou}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setErro(null);
              setTentativa((n) => n + 1);
            }}
          >
            Tentar de novo
          </Button>
        </div>
      ) : null}
      {problema ? <p className="text-sm text-fg-2">Complete as datas acima para ver os números.</p> : null}
      {carregando ? <EsqueletoPainel /> : null}

      {mostrar ? (
        <>
          <Segmented
            value={f.aba}
            onChange={(aba) => mudar({ aba })}
            options={[
              { value: "novos", label: "Leads novos" },
              { value: "clientes", label: "Clientes" },
            ]}
          />
          {f.aba === "clientes" ? (
            <Secao
              titulo="Mensagens para clientes"
              descricao={`Depois da compra, acesso vencendo e vencido. Clientes que receberam ou vão receber alguma delas: ${mostrar.funil.entraram}. A barra compara com esse total.`}
            >
              <Cadencia d={mostrar} abrir={setLista} />
            </Secao>
          ) : (
            <LeadsNovos d={mostrar} abrir={setLista} variosDias={variosDias} />
          )}
        </>
      ) : null}

      <ListaLeads aberta={lista} filtro={chave} onClose={() => setLista(null)} trocar={setLista} />
    </div>
  );
}

function LeadsNovos({ d, abrir, variosDias }: { d: Painel; abrir: (l: Lista) => void; variosDias: boolean }) {
  if (!d.funil.entraram) {
    return (
      <Card className="mt-4">
        <p className="text-sm text-fg-2">Ninguém deu /start neste período.</p>
      </Card>
    );
  }
  const dias = d.serie.dias;
  const rotuloDia = (i: number) =>
    i === 0 || i === dias.length - 1 || (dias.length > 10 && i % Math.ceil(dias.length / 6) === 0) ? dias[i].dia.slice(5).split("-").reverse().join("/") : null;
  const data = (s: string) => s.split("-").reverse().join("/");
  return (
    <>
      <div className="mt-4">
        <FunilPrincipal d={d} abrir={abrir} />
      </div>
      <div className="mt-4">
        <MaiorVazamento d={d} abrir={abrir} />
      </div>

      <Secao titulo="Onde estão os leads" descricao={`Situação agora dos ${d.funil.entraram} que entraram. Cada lead conta uma vez.`}>
        <BarraStatus d={d} abrir={abrir} />
      </Secao>

      <Secao
        titulo="Cadência passo a passo"
        descricao="Interagiram = tocaram em botão ou escreveram depois desta mensagem e antes da próxima. Pararam de interagir aqui = não bloquearam, e a última interação (botão, mensagem ou Pix) foi nesta etapa, mesmo que recente; quem nunca interagiu fica em “ao entrar”. Bloquearam aqui = bloquearam depois desta mensagem e antes da próxima. Pix e vendas contam na última mensagem recebida antes do primeiro Pix de cada lead. A caminho = a próxima mensagem do lead é esta. Clique na linha para ver quem são."
      >
        <Cadencia d={d} abrir={abrir} />
      </Secao>

      <Secao titulo="Recuperação de Pix">
        <RecuperacaoPix d={d} />
      </Secao>

      {d.sacadas.length ? (
        <Secao titulo="Sacadas">
          <Card>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg">
              {d.sacadas.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Card>
        </Secao>
      ) : null}

      <Secao titulo="Quando e de onde vieram" descricao="Contagem dos mesmos leads: Pix, vendas e receita ficam no dia em que a pessoa entrou.">
        <div className="grid gap-4 lg:grid-cols-2">
          {variosDias ? (
            <>
              <Barras titulo="Entraram por dia" dados={dias.map((x) => ({ x: x.dia, v: x.entraram, dica: `${data(x.dia)}: ${x.entraram} entraram, ${x.pix} com Pix` }))} rotuloX={rotuloDia} />
              <Barras titulo="Receita por dia de entrada" formato={brl} dados={dias.map((x) => ({ x: x.dia, v: x.receitaCents, dica: `${data(x.dia)}: ${brl(x.receitaCents)} (${x.vendas} pagaram)` }))} rotuloX={rotuloDia} />
            </>
          ) : null}
          <Barras titulo="Entraram por hora (Brasília)" dados={d.serie.horas.map((h) => ({ x: String(h.hora), v: h.entraram, dica: `${h.hora}h: ${h.entraram}` }))} rotuloX={(i) => (i % 3 === 0 ? `${i}h` : null)} />
          <Barras titulo="Pagaram por hora (Brasília)" dados={d.serie.horas.map((h) => ({ x: String(h.hora), v: h.vendas, dica: `${h.hora}h: ${h.vendas}` }))} rotuloX={(i) => (i % 3 === 0 ? `${i}h` : null)} />
        </div>
        <Card flush className="mt-4">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-fg-3">
                <tr>
                  <th className="px-4 py-2 font-normal">Origem (código do link do /start)</th>
                  <th className="px-2 py-2 text-right font-normal">Entraram</th>
                  <th className="px-2 py-2 text-right font-normal">Pix</th>
                  <th className="px-2 py-2 text-right font-normal">Pagaram</th>
                  <th className="px-2 py-2 text-right font-normal">Conversão</th>
                  <th className="px-4 py-2 text-right font-normal">Receita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 tabular-nums">
                {d.origens.map((o) => (
                  <tr key={o.origem}>
                    <td className="px-4 py-2 text-fg">{o.nome}</td>
                    <td className="px-2 py-2 text-right text-white">{o.entraram}</td>
                    <td className="px-2 py-2 text-right text-white">{o.pix}</td>
                    <td className="px-2 py-2 text-right text-white">{o.vendas}</td>
                    <td className="px-2 py-2 text-right text-fg-2">{pctTxt(o.conversao)}</td>
                    <td className="px-4 py-2 text-right text-fg">{brl(o.receitaCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {d.extras.ticketMedioCents != null ? (
          <p className="mt-3 text-xs text-fg-3">
            Ticket médio {brl(d.extras.ticketMedioCents)} · metade paga em até {d.extras.minutosAtePagarMediana} min depois de gerar o Pix.
          </p>
        ) : null}
      </Secao>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<EsqueletoPainel />}>
      <InsightsFluxo />
    </Suspense>
  );
}

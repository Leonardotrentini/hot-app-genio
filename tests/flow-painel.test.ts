import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  contarStatus,
  ENTRADA,
  filtrarJornadas,
  funil,
  linhasDaCadencia,
  maiorVazamento,
  montarJornadas,
  recuperacaoPix,
  sacadas,
  STATUS,
  type Dados,
  type EtapaIn,
} from "@/lib/flow-jornada";
import { fakePrisma } from "./helpers";

const db = { ...fakePrisma(), $queryRaw: vi.fn() };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { painelFluxo, periodoDoPainel } = await import("@/lib/flow-insights");

const T0 = Date.parse("2026-12-22T15:00:00Z");
/** minutos depois da entrada */
const m = (min: number) => new Date(T0 + min * 60_000);
const AGORA = m(100);

const etapa = (id: string, gatilho: string, atrasoMinutos: number, x: Partial<EtapaIn> = {}): EtapaIn => ({
  id, botId: "b", bot: "@b", gatilho, atrasoMinutos, atrasoSegundos: 0, ordem: 0, texto: id, midia: null, temPlanos: false, ativa: true, ...x,
});
const ETAPAS = [
  etapa("previa", "start", 1),
  etapa("oferta", "start", 2, { temPlanos: true }),
  etapa("sc10", "sem_compra", 10, { temPlanos: true }),
  etapa("sc60", "sem_compra", 60),
  etapa("sc120", "sem_compra", 120),
  etapa("sc300", "sem_compra", 300),
  etapa("vence", "vencendo", 180),
];

/** Banco pequeno montado lead a lead. */
function cenario() {
  const d: Dados = { leads: [], eventos: [], pedidos: [], envios: [], interacoes: [] };
  const lead = (userId: string, o: { recebeu?: [string, number][]; bloqueou?: number; fila?: [string, number][]; bloqueado?: boolean } = {}) => {
    d.leads.push({ botId: "b", userId, nome: userId, username: null, conversaId: null, entrouEm: m(0), origem: null, bloqueado: o.bloqueado ?? o.bloqueou != null });
    for (const [stepId, min] of o.recebeu ?? []) d.eventos.push({ botId: "b", userId, tipo: "flow_enviado", stepId, em: m(min) });
    if (o.bloqueou != null) d.eventos.push({ botId: "b", userId, tipo: "bloqueou_bot", stepId: null, em: m(o.bloqueou) });
    for (const [stepId, min] of o.fila ?? []) d.envios.push({ botId: "b", userId, tipo: "flow_v2", status: "pending", stepId, runAt: m(min), enviadoEm: m(0) });
  };
  const pix = (userId: string, criado: number, o: { pago?: number; status?: string; valor?: number } = {}) =>
    d.pedidos.push({ botId: "b", userId, status: o.pago != null ? "paid" : (o.status ?? "expired"), valorCents: o.valor ?? 1990, criadoEm: m(criado), pagoEm: o.pago != null ? m(o.pago) : null, expiraEm: m(criado + 30) });
  /** tocou em botão ou escreveu */
  const toque = (userId: string, ...min: number[]) => min.forEach((x) => d.interacoes.push({ botId: "b", userId, em: m(x) }));
  const recuperacao = (userId: string, when: string, delayMinutes: number, em: number, status = "sent") =>
    d.envios.push({ botId: "b", userId, tipo: when === "after_pix" ? "pix_recovery" : "pix_recovery_late", status, recuperacao: { when, delayMinutes }, runAt: m(em), enviadoEm: m(em) });
  return { d, lead, pix, recuperacao, toque };
}

function completo() {
  const c = cenario();
  const inicio: [string, number][] = [["previa", 1], ["oferta", 2]];
  c.lead("comprou", { recebeu: inicio });
  c.pix("comprou", 5, { pago: 7 });
  c.lead("comprouESaiu", { recebeu: [...inicio, ["sc10", 10]], bloqueou: 50 });
  c.pix("comprouESaiu", 11, { pago: 12, valor: 1250 });
  c.lead("saiuNaEntrada", { bloqueou: 0.5 });
  c.lead("saiuNaOferta", { recebeu: inicio, bloqueou: 3 });
  c.lead("pixAberto", { recebeu: inicio, fila: [["sc120", 120]] });
  c.pix("pixAberto", 90, { status: "pending" });
  c.lead("emRecuperacao", { recebeu: inicio });
  c.pix("emRecuperacao", 5);
  c.recuperacao("emRecuperacao", "after_expiry", 1440, 1475, "pending");
  c.lead("naCadencia", { recebeu: [...inicio, ["sc10", 10], ["sc60", 60]], fila: [["sc300", 300], ["sc120", 120]] });
  c.lead("terminou", { recebeu: inicio });
  return c.d;
}

describe("status atual de cada lead", () => {
  const js = montarJornadas(completo(), ETAPAS, AGORA);
  it("uma categoria por lead, na ordem comprou › bloqueou › Pix › cadência (ativo ou parado) › terminou", () => {
    expect(Object.fromEntries(js.map((j) => [j.lead.userId, j.status]))).toEqual({
      comprou: "comprou",
      comprouESaiu: "comprou",
      saiuNaEntrada: "bloqueou",
      saiuNaOferta: "bloqueou",
      pixAberto: "pix",
      emRecuperacao: "pix",
      naCadencia: "cadencia_parado",
      terminou: "terminou",
    });
  });
  it("a soma das categorias é igual a Entraram, e a lista do clique tem o mesmo número", () => {
    const s = contarStatus(js);
    expect(s.map((x) => x.status)).toEqual([...STATUS]);
    expect(s.reduce((a, x) => a + x.leads, 0)).toBe(funil(js).entraram);
    for (const x of s) expect(filtrarJornadas(js, `status:${x.status}`)).toHaveLength(x.leads);
  });
});

describe("funil", () => {
  it("cada bloco contém o seguinte, e quem parou entre eles saiu ou não avançou", () => {
    const f = funil(montarJornadas(completo(), ETAPAS, AGORA));
    expect(f).toMatchObject({ entraram: 8, viram: 7, geraramPix: 4, pagaram: 2, receitaCents: 3240 });
    expect(f.entre).toEqual([
      { sairam: 1, ficaram: 0, ativos: 0, parados: 0 },
      { sairam: 1, ficaram: 2, ativos: 0, parados: 2 },
      { sairam: 0, ficaram: 2, ativos: 2, parados: 0 }, // gerar Pix é interação
    ]);
  });
  it("quem gerou Pix pelo botão, antes da etapa da oferta, viu a oferta", () => {
    const c = cenario();
    c.lead("a", { recebeu: [["previa", 1]] });
    c.pix("a", 1.5);
    expect(funil(montarJornadas(c.d, ETAPAS, AGORA))).toMatchObject({ viram: 1, ofertaPorBotao: 1, geraramPix: 1 });
  });
  it("dois Pix do mesmo lead contam um lead; pedido anterior à entrada não conta", () => {
    const c = cenario();
    c.lead("a", { recebeu: [["oferta", 2]] });
    c.pix("a", 5);
    c.pix("a", 40);
    c.lead("b", { recebeu: [["oferta", 2]] });
    c.pix("b", -600);
    expect(funil(montarJornadas(c.d, ETAPAS, AGORA)).geraramPix).toBe(1);
  });
});

describe("cadência", () => {
  const js = montarJornadas(completo(), ETAPAS, AGORA);
  const { linhas, fora, total } = linhasDaCadencia(js, ETAPAS, "novos");
  const l = (id: string) => linhas.find((x) => x.id === id)!;

  it("Bloquearam aqui soma o total de bloqueios de quem entrou, inclusive de quem comprou antes", () => {
    expect(total.sairam).toBe(3);
    expect(linhas.reduce((s, x) => s + x.sairam, 0) + fora.sairam).toBe(3);
    expect([l(ENTRADA).sairam, l("oferta").sairam, l("sc10").sairam]).toEqual([1, 1, 1]);
  });
  it("A caminho: cada lead conta só na próxima etapa da fila", () => {
    expect(l("sc120").aCaminho).toBe(2);
    expect(l("sc300").aCaminho).toBe(0);
    expect(linhas.reduce((s, x) => s + x.aCaminho, 0)).toBe(2);
  });
  it("Pix, vendas e receita das linhas somam o funil", () => {
    const soma = (k: "pix" | "vendas" | "receitaCents") => linhas.reduce((s, x) => s + x[k], 0) + fora[k];
    const f = funil(js);
    expect([soma("pix"), soma("vendas"), soma("receitaCents")]).toEqual([f.geraramPix, f.pagaram, f.receitaCents]);
  });
  it("mensagens de cliente ficam na outra aba", () => {
    expect(linhas.some((x) => x.id === "vence")).toBe(false);
    expect(linhasDaCadencia(js, ETAPAS, "clientes").linhas.map((x) => x.id)).toEqual(["vence"]);
  });
  it("quem bloqueou não está a caminho de nada, nem etapa desligada recebe gente", () => {
    const c = cenario();
    c.lead("a", { bloqueou: 5, fila: [["sc10", 10]] });
    c.lead("b", { fila: [["off", 10], ["sc60", 60]] });
    const r = montarJornadas(c.d, [...ETAPAS, etapa("off", "sem_compra", 10, { ativa: false })], AGORA);
    expect(r.map((j) => j.proxima)).toEqual([null, "sc60"]);
  });
  it("lead que bloqueou e voltou não conta como saída; bloqueio sem evento conta na última etapa", () => {
    const c = cenario();
    c.lead("voltou", { recebeu: [["previa", 1]], bloqueou: 5, bloqueado: false });
    c.lead("semEvento", { recebeu: [["previa", 1], ["oferta", 2]], bloqueado: true });
    expect(montarJornadas(c.d, ETAPAS, AGORA).map((j) => j.saiuEm)).toEqual([null, "oferta"]);
  });
});

describe("interação", () => {
  const D = 24 * 60;
  const inicio: [string, number][] = [["previa", 1], ["oferta", 2], ["sc10", 10]];
  const fila: [string, number][] = [["sc300", 3 * D]];
  function montar() {
    const c = cenario();
    c.lead("nunca", { recebeu: inicio, fila });
    c.lead("antesDaPrimeira", { recebeu: inicio, fila });
    c.toque("antesDaPrimeira", 0.5);
    c.lead("parouNaOferta", { recebeu: inicio, fila });
    c.toque("parouNaOferta", 1.2, 1.4, 3, 4); // vários toques: uma linha em "pararam", uma vez por etapa em "interagiram"
    c.lead("ativoNaSc10", { recebeu: inicio, fila });
    c.toque("ativoNaSc10", 3, 2 * D - 60);
    c.lead("gerouPix", { recebeu: inicio, fila });
    c.toque("gerouPix", 3);
    c.pix("gerouPix", 12);
    c.lead("bloqueou", { recebeu: inicio, bloqueou: 11 });
    c.toque("bloqueou", 3);
    c.lead("comprou", { recebeu: inicio });
    c.toque("comprou", 5);
    c.pix("comprou", 5, { pago: 6 });
    c.toque("deOutro", 3); // não entrou no período
    c.d.interacoes.push({ botId: "b", userId: "nunca", em: m(-60) }); // antes de entrar
    return montarJornadas(c.d, ETAPAS, m(2 * D));
  }
  const js = montar();
  const { linhas, fora, total } = linhasDaCadencia(js, ETAPAS, "novos");
  const l = (id: string) => linhas.find((x) => x.id === id)!;

  it("Pararam aqui: a linha da última interação; quem nunca interagiu fica em ao entrar", () => {
    expect(Object.fromEntries(js.map((j) => [j.lead.userId, j.parouEm]))).toEqual({
      nunca: ENTRADA, antesDaPrimeira: ENTRADA, parouNaOferta: "oferta", ativoNaSc10: "sc10", gerouPix: "sc10", bloqueou: null, comprou: "oferta",
    });
  });
  it("cada lead está em uma linha só: pararam + bloquearam = entraram", () => {
    const pararam = linhas.flatMap((x) => filtrarJornadas(js, `pararam:${x.id}`).map((j) => j.lead.userId));
    const sairam = linhas.flatMap((x) => filtrarJornadas(js, `sairam:${x.id}`).map((j) => j.lead.userId));
    expect(new Set([...pararam, ...sairam]).size).toBe(pararam.length + sairam.length);
    expect(pararam.length + sairam.length).toBe(funil(js).entraram);
    expect(total.pararam + total.sairam).toBe(js.length);
    expect(fora.pararam).toBe(0);
  });
  it("Interagiram: leads únicos por etapa, sobre quem chegou nela", () => {
    expect([ENTRADA, "previa", "oferta", "sc10"].map((id) => l(id).interagiram)).toEqual([1, 1, 5, 1]);
    expect(l("oferta")).toMatchObject({ chegaram: 7, interagiramPct: 71.4 });
    for (const x of linhas) {
      expect(x.interagiram).toBeLessThanOrEqual(x.chegaram);
      expect(filtrarJornadas(js, `interagiram:${x.id}`)).toHaveLength(x.interagiram);
    }
  });
  it("a cadência se divide em ativo e sem interagir, e a barra continua somando quem entrou", () => {
    const s = Object.fromEntries(contarStatus(js).map((x) => [x.status, x.leads]));
    expect(s).toEqual({ comprou: 1, bloqueou: 1, pix: 0, cadencia_ativo: 1, cadencia_parado: 4, terminou: 0 });
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(js.length);
  });
  it("24 h exatas sem interagir já não é ativo", () => {
    const c = cenario();
    c.lead("a", { fila });
    c.toque("a", 10);
    expect(montarJornadas(c.d, ETAPAS, m(D + 9.9))[0].status).toBe("cadencia_ativo");
    expect(montarJornadas(c.d, ETAPAS, m(D + 10))[0].status).toBe("cadencia_parado");
  });
  it("entre a oferta e o Pix: bloquearam + pararam + ativos = quem viu e não gerou", () => {
    const f = funil(js);
    expect(f.entre[1]).toEqual({ sairam: 1, ficaram: 4, ativos: 1, parados: 3 });
    expect(f.entre[1].sairam + f.entre[1].parados + f.entre[1].ativos).toBe(f.viram - f.geraramPix);
  });
});

describe("maior vazamento e sacadas", () => {
  /** n leads receberam a oferta, dos quais `sairam` bloquearam nela; `poucos` seguiram e todos saíram na sc10 */
  const muitos = (n: number, sairam: number, poucos = 0) => {
    const c = cenario();
    for (let i = 0; i < n; i += 1) {
      const segue = i >= n - poucos;
      c.lead(`u${i}`, { recebeu: [["oferta", 2], ...(segue ? [["sc10", 10] as [string, number]] : [])], ...(segue ? { bloqueou: 11 } : i < sairam ? { bloqueou: 3 } : {}) });
    }
    return linhasDaCadencia(montarJornadas(c.d, ETAPAS, AGORA), ETAPAS, "novos").linhas;
  };
  const horas = Array.from({ length: 24 }, (_, hora) => ({ hora, entraram: 0 }));

  it("só compara etapas com 30 leads ou mais que chegaram", () => {
    expect(maiorVazamento(muitos(104, 24, 10))).toMatchObject({ situacao: "ok", id: "oferta", sairam: 24, chegaram: 104, pct: 23 });
    expect(maiorVazamento(muitos(29, 20)).situacao).toBe("poucos");
    expect(maiorVazamento(muitos(40, 0)).situacao).toBe("nenhum");
  });
  it("etapa sem venda nunca é a que mais converte", () => {
    const s = sacadas(muitos(50, 5), horas);
    expect(s.join(" ")).not.toContain("mais converte");
    expect(s[0]).toContain("Nenhuma etapa com 30 leads ou mais teve venda");
    expect(sacadas(muitos(29, 5), horas)).toEqual([]);
  });
});

describe("recuperação de Pix", () => {
  it("o pagamento conta para a última mensagem recebida antes dele", () => {
    const c = cenario();
    c.lead("direto", { recebeu: [["oferta", 2]] });
    c.pix("direto", 5, { pago: 6 });
    c.lead("comOferta", { recebeu: [["oferta", 2]] });
    c.pix("comOferta", 5);
    c.recuperacao("comOferta", "after_pix", 2, 7);
    c.recuperacao("comOferta", "after_expiry", 0, 35);
    c.pix("comOferta", 40, { pago: 41 });
    const r = recuperacaoPix(montarJornadas(c.d, ETAPAS, AGORA), [{ when: "after_pix", delayMinutes: 2 }, { when: "after_pix", delayMinutes: 8 }, { when: "after_expiry", delayMinutes: 0 }], AGORA);
    expect(r).toMatchObject({ leads: 2, pix: 3, pixPagos: 2, taxaPagamento: 66.7, venceram: 1, pagaram: 2, pagaramSemMensagem: 1 });
    expect(r.lembretes.map((x) => [x.delayMinutes, x.receberam, x.pagaram])).toEqual([[2, 1, 0], [8, 0, 0]]);
    expect(r.ofertas.map((x) => [x.receberam, x.pagaram])).toEqual([[1, 1]]);
  });
});

describe("período da página, no fuso de Brasília", () => {
  it("Hoje começa à meia-noite de Brasília, mesmo quando em UTC já é amanhã", () => {
    const p = periodoDoPainel({ periodo: "hoje" }, new Date("2026-12-23T01:30:00Z")); // 22:30 do dia 22
    expect(p.desde.toISOString()).toBe("2026-12-22T03:00:00.000Z");
    expect(p.ate.toISOString()).toBe("2026-12-23T02:59:59.999Z");
    expect(p).toMatchObject({ dias: 1, incluiHoje: true });
    expect(periodoDoPainel({}, new Date("2026-12-23T03:00:00Z")).desde.toISOString()).toBe("2026-12-23T03:00:00.000Z");
  });
  it("Ontem, 7 dias e Datas", () => {
    const agora = new Date("2026-12-22T15:00:00Z");
    expect(periodoDoPainel({ periodo: "ontem" }, agora)).toMatchObject({ dias: 1, incluiHoje: false, desde: new Date("2026-12-21T03:00:00Z") });
    expect(periodoDoPainel({ periodo: "7d" }, agora)).toMatchObject({ dias: 7, incluiHoje: true, desde: new Date("2026-12-16T03:00:00Z") });
    expect(periodoDoPainel({ periodo: "datas", desde: "2026-12-01", ate: "2026-12-03" }, agora)).toMatchObject({ dias: 3, incluiHoje: false });
  });
  it("data incompleta ou invertida dá um erro claro", () => {
    expect(() => periodoDoPainel({ periodo: "datas", desde: "2026-12-01" })).toThrow("Escolha as duas datas");
    expect(() => periodoDoPainel({ periodo: "datas", desde: "2026-12-05", ate: "2026-12-01" })).toThrow(/antes/);
  });
});

describe("painelFluxo: consultas", () => {
  const TESTE = "999001";
  const consultas = () => db.$queryRaw.mock.calls.map(([s, ...v]) => Prisma.sql(s as TemplateStringsArray, ...v));
  let leads: number;

  beforeEach(() => {
    vi.clearAllMocks();
    leads = 1;
    vi.stubEnv("INSIGHTS_TEST_IDS", ` ${TESTE}, 999002 `);
    db.bot.findMany.mockResolvedValue([{ id: "b", name: "B", username: "b" }]);
    db.flowStep.findMany.mockResolvedValue([]);
    db.$queryRaw.mockImplementation(async (s: TemplateStringsArray, ...v: unknown[]) => {
      const q = Prisma.sql(s, ...v);
      if (q.sql.includes('FROM c\n    LEFT JOIN "Lead"')) {
        // o "banco" tem o lead de teste e respeita o NOT IN da consulta
        const ids = [...Array.from({ length: leads }, (_, i) => `u${i}`), TESTE].filter((id) => !(q.sql.includes("NOT IN") && q.values.includes(id)));
        return ids.map((userId) => ({ botId: "b", userId, entrou: m(0), origem: null, status: "active", username: null, firstName: null, lastName: null, conversaId: null }));
      }
      if (q.sql.includes("bloqueou_bot")) return [{ botId: "b", userId: "u0", tipo: "flow_enviado", stepId: "sumiu", em: m(4), meta: '{"gatilho":"sem_compra"}' }];
      return [];
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  const rodar = (x: object = {}) => painelFluxo({ botIds: ["b"], periodo: periodoDoPainel({ periodo: "hoje" }, AGORA), agora: AGORA, ...x });

  it("testes ficam fora dos leads, das mensagens, dos Pix e das vendas por padrão", async () => {
    expect((await rodar()).funil.entraram).toBe(1);
    const qs = consultas();
    expect(qs.length).toBeGreaterThanOrEqual(4);
    for (const q of qs) expect(q.values).toEqual(expect.arrayContaining([TESTE, "999002"]));
  });
  it("com o filtro desligado eles entram", async () => {
    expect((await rodar({ excluirTestes: false })).funil.entraram).toBe(2);
    for (const q of consultas()) expect(q.values).not.toContain(TESTE);
  });
  it("etapa apagada vira linha, com o horário em que chegou", async () => {
    const r = await rodar();
    expect(r.cadencia.linhas.find((l) => l.id === "sumiu")).toMatchObject({ apagada: true, gatilho: "sem_compra", atrasoMinutos: 4, chegaram: 1 });
  });
  it("só compara com o período anterior quando ele tem 30 leads ou mais", async () => {
    leads = 29;
    expect((await rodar()).anterior).toBeNull();
    leads = 30;
    expect((await rodar()).anterior).toMatchObject({ entraram: 30 });
  });
});

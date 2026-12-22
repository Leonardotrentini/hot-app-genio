import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const base = fakePrisma();
const db = {
  ...base,
  smartLink: fakePrisma().bot,
  $queryRaw: vi.fn(),
};
(db.order as unknown as { aggregate: unknown }).aggregate = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { insightsFluxo, resolverPeriodo } = await import("@/lib/flow-insights");

const sql = (strings: TemplateStringsArray) => strings.join("?");

beforeEach(() => {
  vi.clearAllMocks();
  const agg = (db.order as unknown as { aggregate: ReturnType<typeof vi.fn> }).aggregate;
  agg.mockResolvedValue({ _sum: { amountCents: 2580 }, _count: 2 });
  db.bot.findMany.mockResolvedValue([{ id: "b1", name: "Bot", username: "thayna_bot" }]);
  db.flowStep.findMany.mockResolvedValue([
    { id: "s2", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 80, ordem: 0, texto: "<b>R$12,90</b> 3 dias", midiaId: null, planIdsJson: '["p"]', ativo: true, publicado: true, excluirAoPublicar: false },
    { id: "s1", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 20, ordem: 0, texto: "oi", midiaId: "m", planIdsJson: "[]", ativo: true, publicado: true, excluirAoPublicar: false },
  ]);
  db.followUp.findMany.mockResolvedValue([
    // na ordem do horário: u1 espera a s1 e depois a s2, mas só conta na primeira
    { botId: "b1", payloadJson: '{"stepId":"s1"}', telegramUserId: "u1" },
    { botId: "b1", payloadJson: '{"stepId":"s2"}', telegramUserId: "u2" },
    { botId: "b1", payloadJson: '{"stepId":"s2"}', telegramUserId: "u1" },
    { botId: "b1", payloadJson: '{"stepId":"s2","teste":true}', telegramUserId: "u9" },
  ]);
  db.order.count.mockResolvedValue(4);
  db.order.groupBy.mockResolvedValue([{ type: "principal", _count: 2, _sum: { amountCents: 2580 } }]);
  db.order.findMany.mockResolvedValue([
    { createdAt: new Date(0), paidAt: new Date(4 * 60000) },
    { createdAt: new Date(0), paidAt: new Date(10 * 60000) },
  ]);
  db.lead.count.mockResolvedValue(40);
  db.event.count.mockResolvedValue(3);
  db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
    const q = sql(strings);
    if (q.includes("'flow_enviado', 'flow_falhou'"))
      return [
        { stepId: "s1", tipo: "flow_enviado", n: 35, u: 35 },
        { stepId: "s2", tipo: "flow_enviado", n: 29, u: 29 },
        { stepId: "s2", tipo: "flow_falhou", n: 1, u: 1 },
        { stepId: "velha", tipo: "flow_enviado", n: 5, u: 5 },
      ];
    if (q.includes("LATERAL"))
      return [
        { stepId: "s2", tipo: "pix_gerado", n: 2, v: 2580 },
        { stepId: "s2", tipo: "pix_pago", n: 1, v: 1290 },
        { stepId: "s1", tipo: "bloqueou_bot", n: 2, v: 0 },
        { stepId: null, tipo: "pix_pago", n: 1, v: 1290 },
      ];
    if (q.includes("to_char")) return [{ dia: "2026-12-12", pix: 4, vendas: 1, receita: 1290 }];
    if (q.includes("extract(hour")) return [{ h: 21, starts: 13, vendas: 1 }];
    return [{ origem: "p_P1", tipo: "start", n: 10, v: 0 }, { origem: "p_P1", tipo: "pix_pago", n: 1, v: 1290 }];
  });
  db.channelPost.findMany.mockResolvedValue([{ id: "P1", sentAt: null, channel: { title: "Prévias" } }]);
});

describe("período", () => {
  it("datas em Brasília, dia inteiro no fim", () => {
    const p = resolverPeriodo({ desde: "2026-12-01", ate: "2026-12-12" });
    expect(p.desde.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(p.ate.toISOString()).toBe("2026-12-13T02:59:59.999Z");
  });
  it("rejeita período invertido ou longo demais", () => {
    expect(() => resolverPeriodo({ desde: "2026-12-10", ate: "2026-12-01" })).toThrow();
    expect(() => resolverPeriodo({ desde: "2024-01-01", ate: "2026-12-01" })).toThrow(/366/);
  });
});

describe("insights do fluxo", () => {
  it("monta o funil por etapa na ordem do atraso, com atribuição e aguardando", async () => {
    const r = await insightsFluxo({ botIds: ["b1"], periodo: resolverPeriodo({ dias: 30 }) });
    expect(r.etapas.map((e) => e.stepId)).toEqual(["s1", "s2"]);
    const [s1, s2] = r.etapas;
    expect(s1).toMatchObject({ leads: 35, bloqueios: 2, taxaBloqueio: 5.7, temMidia: true, aguardando: 1 });
    expect(s2).toMatchObject({ leads: 29, falhas: 1, pix: 2, vendas: 1, receitaCents: 1290, aguardando: 1, texto: "R$12,90 3 dias", temPlanos: true });
    expect(r.leadsNaCadencia).toBe(2);
    expect(r.semEtapa).toMatchObject({ vendas: 1, receitaCents: 1290 });
    expect(r.etapasRemovidas).toMatchObject({ enviados: 5 });
  });

  it("resumo: taxa de pagamento, ticket e mediana até pagar", async () => {
    const r = await insightsFluxo({ botIds: ["b1"], periodo: resolverPeriodo({ dias: 7 }) });
    expect(r.resumo).toMatchObject({ pixGerados: 4, pixPagos: 2, taxaPagamentoPix: 50, ticketMedioCents: 1290, conversaoLeadVenda: 5, minutosAtePagarMediana: 10 });
    expect(r.resumoAnterior).not.toBeNull();
  });

  it("séries preenchem horas vazias e origem de post ganha nome do canal", async () => {
    const r = await insightsFluxo({ botIds: ["b1"], periodo: resolverPeriodo({ dias: 7 }) });
    expect(r.serie.horas).toHaveLength(24);
    expect(r.serie.horas[21]).toEqual({ hora: 21, starts: 13, vendas: 1 });
    expect(r.serie.dias.length).toBeGreaterThanOrEqual(7);
    expect(r.origens[0]).toMatchObject({ nome: "Post · Prévias", starts: 10, vendas: 1, conversao: 10 });
  });
});

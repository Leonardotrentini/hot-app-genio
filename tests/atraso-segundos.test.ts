import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const depois: (() => Promise<unknown>)[] = [];
vi.mock("next/server", async (o) => ({ ...(await o<object>()), after: (f: () => Promise<unknown>) => depois.push(f) }));
const processFollowUp = vi.fn();
vi.mock("@/lib/followups", () => ({ processFollowUp }));
const { onStartFlow, runFlowJob, saveDraftEdit, spaceRunAts, updateStep } = await import("@/lib/flow-steps");
const { despacharEtapas } = await import("@/lib/flow-despacho");

const T0 = new Date("2026-12-19T15:00:00Z").getTime();
const etapa = (id: string, atrasoMinutos: number, atrasoSegundos = 0, o: object = {}) => ({
  id, botId: "b1", gatilho: "apos_start", atrasoMinutos, atrasoSegundos, texto: id, midiaId: null, botoesJson: "[]", planIdsJson: "[]",
  ordem: 0, ativo: true, publicado: true, rascunhoJson: null, excluirAoPublicar: false, audioUrl: null, ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  depois.length = 0;
  vi.useFakeTimers({ now: T0 });
  db.followUp.findMany.mockResolvedValue([]);
  db.bot.findUnique.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe("atraso em segundos", () => {
  it("/start agenda no segundo certo, em ordem, e deixa o after de prontidão", async () => {
    db.flowStep.findMany.mockResolvedValue([etapa("c", 1), etapa("b", 0, 30), etapa("a", 0, 10)]);
    await onStartFlow("b1", 9);
    const jobs = db.followUp.createMany.mock.calls[0][0].data as { runAt: Date; payloadJson: string }[];
    expect(jobs.map((j) => [JSON.parse(j.payloadJson).stepId, (j.runAt.getTime() - T0) / 1000])).toEqual([["a", 10], ["b", 30], ["c", 60]]);
    expect(jobs.map((j) => JSON.parse(j.payloadJson).rapida ?? false)).toEqual([true, true, false]);
    expect(depois).toHaveLength(1);
  });

  it("sem segundos nada muda: 1 por minuto e sem after", async () => {
    expect(spaceRunAts([T0, T0])).toEqual([T0, T0 + 60_000]);
    expect(spaceRunAts([T0, T0], [], 60_000, [5_000, 5_000])).toEqual([T0, T0 + 5_000]);
    db.flowStep.findMany.mockResolvedValue([etapa("c", 1)]);
    await onStartFlow("b1", 9);
    expect(depois).toHaveLength(0);
  });

  it("etapa rápida não é adiada por outra que acabou de sair; a comum continua sendo", async () => {
    db.flowStep.findUnique.mockResolvedValue(etapa("a", 0, 10));
    db.followUp.findMany.mockResolvedValue([{ type: "flow_v2", payloadJson: JSON.stringify({ gatilho: "apos_start" }), updatedAt: new Date() }]);
    const job = (rapida: boolean) => ({ id: "f", botId: "b1", telegramUserId: "9", createdAt: new Date(), payloadJson: JSON.stringify({ stepId: "a", gatilho: "apos_start", rapida }) });
    expect(await runFlowJob(job(false))).toBe("deferred");
    expect(await runFlowJob(job(true))).toBe("skipped"); // passou da trava; parou só no bot inexistente
  });

  it("mudar só os minutos zera os segundos antigos", async () => {
    db.flowStep.findUnique.mockResolvedValue(etapa("a", 0, 30));
    db.flowStep.findFirst.mockResolvedValue(etapa("a", 0, 30, { publicado: false }));
    db.flowStep.update.mockResolvedValue(etapa("a", 5));
    await updateStep("a", { atrasoMinutos: 5 });
    await saveDraftEdit("b1", "a", { atrasoMinutos: 1, atrasoSegundos: 30 });
    expect(db.flowStep.update.mock.calls.map((c) => c[0].data)).toEqual([{ atrasoMinutos: 5, atrasoSegundos: 0 }, { atrasoMinutos: 1, atrasoSegundos: 30 }]);
  });
});

describe("despacho", () => {
  it("manda cada uma no seu horário, sem uma pessoa atrasar a outra", async () => {
    const r = (id: string, s: number, u: string) => ({ id, runAt: new Date(T0 + s * 1000), botId: "b1", telegramUserId: u });
    db.followUp.findMany.mockResolvedValue([r("velha", -20, "1"), r("a", 10, "1"), r("x", 12, "2"), r("b", 30, "1")]);
    const saida: [string, number][] = [];
    processFollowUp.mockImplementation(async (id: string) => (saida.push([id, (Date.now() - T0) / 1000]), "sent"));
    const p = despacharEtapas({ janelaMs: 50_000 });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await p).toEqual({ previstas: 4, sent: 4 });
    expect(saida).toEqual([["velha", 0], ["a", 10], ["x", 12], ["b", 30]]);
  });

  it("erro em um envio não para os outros", async () => {
    db.followUp.findMany.mockResolvedValue(["a", "b"].map((id) => ({ id, runAt: new Date(T0), botId: "b1", telegramUserId: "1" })));
    processFollowUp.mockRejectedValueOnce(new Error("rede")).mockResolvedValueOnce("sent");
    expect(await despacharEtapas({ janelaMs: 1 })).toEqual({ previstas: 2, sent: 1 });
  });
});

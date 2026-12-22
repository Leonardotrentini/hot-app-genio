import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { onPaidFlow, runFlowJob, testFlow, spaceRunAts, createSteps, publishFlow, deleteBotFlow, sendStep, saveDraftEdit } = await import("@/lib/flow-steps");

describe("fluxo sem_compra", () => {
  beforeEach(() => vi.clearAllMocks());

  it("compra cancela só as etapas sem_compra pendentes do lead e agenda apos_compra", async () => {
    db.followUp.findMany.mockResolvedValueOnce([
      { id: "f1", payloadJson: JSON.stringify({ stepId: "s1", gatilho: "sem_compra" }) },
      { id: "f2", payloadJson: JSON.stringify({ stepId: "s2", gatilho: "apos_start" }) },
      { id: "f3", payloadJson: JSON.stringify({ stepId: "s3", gatilho: "sem_compra" }) },
    ]);
    db.flowStep.findMany.mockResolvedValue([
      { id: "pc", botId: "b1", gatilho: "apos_compra", atrasoMinutos: 30, texto: "valeu", midiaId: null, botoesJson: "[]", ordem: 0, ativo: true },
    ]);
    const r = await onPaidFlow("b1", "555");
    expect(db.followUp.findMany.mock.calls[0][0].where).toMatchObject({ botId: "b1", telegramUserId: "555", type: "flow_v2", status: "pending" });
    expect(db.followUp.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["f1", "f3"] } }, data: { status: "cancelled" } });
    expect(r).toEqual({ cancelled: 2, cancelledFunnel: 0, scheduled: 1 });
    const created = db.followUp.createMany.mock.calls[0][0].data[0];
    expect(JSON.parse(created.payloadJson)).toMatchObject({ stepId: "pc", gatilho: "apos_compra" });
  });

  it("se a compra chegar antes do job, a etapa sem_compra é pulada na hora de enviar", async () => {
    db.flowStep.findUnique.mockResolvedValue({ id: "s1", ativo: true, gatilho: "sem_compra" });
    db.order.count.mockResolvedValue(1);
    const r = await runFlowJob({
      id: "f1", botId: "b1", telegramUserId: "555", createdAt: new Date(),
      payloadJson: JSON.stringify({ stepId: "s1", gatilho: "sem_compra" }),
    });
    expect(r).toBe("skipped");
    expect(db.bot.findUnique).not.toHaveBeenCalled();
  });

  it("testar_fluxo sem confirmar só devolve a prévia", async () => {
    db.flowStep.findMany.mockResolvedValue([
      { id: "s", botId: "b1", gatilho: "start", atrasoMinutos: 0, texto: "oi", midiaId: null, botoesJson: "[]", ordem: 0, ativo: true },
    ]);
    const r = await testFlow({ botId: "b1", telegramUserId: "555", confirmar: false });
    expect(r).toMatchObject({ preview: true });
    expect(db.bot.findUnique).not.toHaveBeenCalled();
  });
});

const step = (o: Record<string, unknown> = {}) => ({
  id: "s", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 10, texto: "oi", midiaId: null, botoesJson: "[]",
  ordem: 0, ativo: true, publicado: true, rascunhoJson: null, excluirAoPublicar: false, planIdsJson: "[]", audioUrl: null, ...o,
});

describe("fluxo unificado", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.followUp.findMany.mockResolvedValue([]);
    db.flowStep.findMany.mockResolvedValue([]);
  });

  it("nunca agenda duas etapas no mesmo minuto para o mesmo lead", () => {
    const t0 = 1_000_000_000_000;
    const out = spaceRunAts([t0, t0, t0 + 30_000, t0 + 10 * 60_000], [t0 + 60_000]);
    const all = [...out, t0 + 60_000].sort((a, b) => a - b);
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(60_000);
    expect(out[3]).toBe(t0 + 10 * 60_000); // longe dos outros: não mexe
  });

  it("lote: uma etapa inválida → nenhuma criada", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1" });
    await expect(
      createSteps("b1", [{ gatilho: "start", texto: "ok" }, { gatilho: "xx" as never, texto: "ruim" }]),
    ).rejects.toThrow(/Etapa 2/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("lote cria numa transação; publicar:false entra como rascunho", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1" });
    db.flowStep.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => step({ ...data, id: "n" }));
    const r = await createSteps("b1", [{ gatilho: "start", texto: "a" }, { gatilho: "vencido", atrasoMinutos: 60, texto: "b" }], { publicar: false });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.flowStep.create.mock.calls.map((c) => (c[0] as { data: { publicado: boolean } }).data.publicado)).toEqual([false, false]);
    expect(r).toHaveLength(2);
  });

  it("limite de 200 etapas por chamada", async () => {
    await expect(createSteps("b1", Array.from({ length: 201 }, () => ({ gatilho: "start" as const, texto: "x" })))).rejects.toThrow(/200/);
  });

  it("etapa precisa de texto, mídia ou produtos", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1" });
    await expect(createSteps("b1", [{ gatilho: "start" }])).rejects.toThrow(/texto, mídia ou produtos/);
  });

  it("editar etapa publicada pelo painel vai para o rascunho, não altera a versão publicada", async () => {
    db.flowStep.findFirst.mockResolvedValue(step());
    db.flowStep.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => step(data));
    const v = await saveDraftEdit("b1", "s", { texto: "novo" });
    expect(db.flowStep.update.mock.calls[0][0].data).toEqual({ rascunhoJson: JSON.stringify({ texto: "novo" }) });
    expect(v).toMatchObject({ texto: "novo", alterado: true, publicado: true });
  });

  it("publicar aplica rascunhos, publica novas e apaga as marcadas (cancelando os envios delas)", async () => {
    db.flowStep.findMany.mockResolvedValue([
      step({ id: "a", rascunhoJson: JSON.stringify({ texto: "v2" }) }),
      step({ id: "b", publicado: false }),
      step({ id: "c", excluirAoPublicar: true }),
    ]);
    db.followUp.updateMany.mockResolvedValue({ count: 3 });
    const r = await publishFlow("b1");
    expect(db.flowStep.update).toHaveBeenCalledWith({ where: { id: "a" }, data: { texto: "v2", rascunhoJson: null } });
    expect(db.flowStep.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["c"] } } });
    expect(r).toMatchObject({ publicadas: 1, alteradas: 1, excluidas: 1, enviosCancelados: 3, totalEtapas: 2 });
  });

  it("excluir_fluxo_bot sem confirmar não apaga nada", async () => {
    db.flowStep.findMany.mockResolvedValue([{ id: "a", gatilho: "start" }, { id: "b", gatilho: "start" }]);
    const r = await deleteBotFlow({ botId: "b1", confirmar: false });
    expect(r).toMatchObject({ preview: true, porGatilho: { start: 2 } });
    expect(db.flowStep.deleteMany).not.toHaveBeenCalled();
  });

  it("excluir_fluxo_bot por gatilho cancela envios pendentes e apaga", async () => {
    db.flowStep.findMany.mockResolvedValue([{ id: "a", gatilho: "vencido" }]);
    db.followUp.updateMany.mockResolvedValue({ count: 4 });
    db.flowStep.deleteMany.mockResolvedValue({ count: 1 });
    const r = await deleteBotFlow({ botId: "b1", gatilho: "vencido", confirmar: true });
    expect(db.flowStep.findMany.mock.calls[0][0].where).toEqual({ botId: "b1", gatilho: "vencido" });
    expect(r).toMatchObject({ excluidas: 1, enviosCancelados: 4 });
  });

  it("403 (bloqueou o bot) cancela TODOS os envios pendentes do lead", async () => {
    const api = { sendMessage: vi.fn().mockRejectedValue({ error_code: 403, description: "Forbidden: bot was blocked by the user" }) };
    const ok = await sendStep(api as never, "b1", 555, step());
    expect(ok).toBe(false);
    expect(db.lead.updateMany).toHaveBeenCalledWith({ where: { botId: "b1", telegramUserId: "555", status: { not: "blocked" } }, data: { status: "blocked" } });
    expect(db.followUp.updateMany).toHaveBeenCalledWith({
      where: { botId: "b1", telegramUserId: "555", status: "pending" },
      data: { status: "cancelled" },
    });
  });

  it("etapa em rascunho não é enviada", async () => {
    db.flowStep.findUnique.mockResolvedValue(step({ publicado: false }));
    const r = await runFlowJob({ id: "f", botId: "b1", telegramUserId: "555", createdAt: new Date(), payloadJson: JSON.stringify({ stepId: "s", gatilho: "apos_start" }) });
    expect(r).toBe("skipped");
  });

  it("se outra etapa saiu há menos de 1 min para o lead, adia", async () => {
    db.flowStep.findUnique.mockResolvedValue(step({ gatilho: "apos_start" }));
    db.lead.findFirst.mockResolvedValue({ status: "active" });
    db.followUp.findMany.mockResolvedValue([{ type: "flow_v2", payloadJson: JSON.stringify({ gatilho: "apos_start" }), updatedAt: new Date() }]);
    const r = await runFlowJob({ id: "f", botId: "b1", telegramUserId: "555", createdAt: new Date(), payloadJson: JSON.stringify({ stepId: "s", gatilho: "apos_start" }) });
    expect(r).toBe("deferred");
    // não chegou a criar o cliente do Telegram (só leu funil/silêncio do bot)
    for (const c of db.bot.findUnique.mock.calls) expect(c[0].select).toBeDefined();
  });
});

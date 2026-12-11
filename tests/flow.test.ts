import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { onPaidFlow, runFlowJob, testFlow } = await import("@/lib/flow-steps");

describe("fluxo sem_compra", () => {
  beforeEach(() => vi.clearAllMocks());

  it("compra cancela só as etapas sem_compra pendentes do lead e agenda apos_compra", async () => {
    db.followUp.findMany.mockResolvedValue([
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
    expect(r).toEqual({ cancelled: 2, scheduled: 1 });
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

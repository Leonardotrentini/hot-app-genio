import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
const { runFlowJob, FOLGA_PIX_MS } = await import("@/lib/flow-steps");

const MIN = 60_000;
const daqui = (min: number) => new Date(Date.now() + min * MIN);
const pedido = (o: object = {}) => ({ createdAt: daqui(-5), expiresAt: daqui(25), ...o });

beforeEach(() => {
  vi.clearAllMocks();
  api.sendMessage.mockResolvedValue({ message_id: 1 });
  db.bot.findUnique.mockResolvedValue({ id: "b1", tokenEnc: "x", isActive: true });
  db.followUp.findMany.mockResolvedValue([]);
});

describe("etapa sem_compra com PIX pendente", () => {
  const job = (gatilho = "sem_compra", extra: object = {}) =>
    runFlowJob({ id: "f1", botId: "b1", telegramUserId: "5", createdAt: daqui(-10), payloadJson: JSON.stringify({ stepId: "s1", gatilho, ...extra }) });
  beforeEach(() => {
    db.flowStep.findUnique.mockImplementation(async () => ({ id: "s1", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 7, texto: "Volta", midiaId: null, botoesJson: "[]", ativo: true, publicado: true }));
  });

  it("não sai agora e volta 10 min depois do vencimento", async () => {
    const o = pedido();
    db.order.findFirst.mockResolvedValue(o);
    for (const g of ["sem_compra", "apos_start"]) {
      db.followUp.update.mockClear();
      expect(await job(g)).toBe("rescheduled");
      expect(db.followUp.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { status: "pending", runAt: new Date(o.expiresAt.getTime() + FOLGA_PIX_MS) } });
    }
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("duas etapas adiadas pelo mesmo PIX voltam com 1 min entre elas", async () => {
    const o = pedido();
    const volta = o.expiresAt.getTime() + FOLGA_PIX_MS;
    db.order.findFirst.mockResolvedValue(o);
    db.followUp.findMany.mockResolvedValue([{ runAt: new Date(volta) }]);
    await job("sem_compra", { rapida: true });
    expect(db.followUp.update.mock.calls[0][0].data.runAt.getTime()).toBe(volta + MIN);
  });

  it("PIX vencido ou nenhum PIX: a etapa sai normalmente", async () => {
    for (const o of [null, pedido({ expiresAt: daqui(-1) })]) {
      db.order.findFirst.mockResolvedValueOnce(o);
      expect(await job()).toBe("sent");
    }
    expect(api.sendMessage.mock.calls.filter((c) => c[1] === "Volta")).toHaveLength(2);
  });
});

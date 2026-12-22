import { beforeEach, describe, expect, it, vi } from "vitest";

const db = { order: { findMany: vi.fn() }, conversation: { findMany: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/telegram", () => ({}));
vi.mock("@/lib/conversations", () => ({}));
vi.mock("@/lib/funnel", () => ({}));
const { GET } = await import("@/app/api/conversations/route");

const pedir = (qs: string) => GET(new Request(`http://x/api/conversations${qs}`, { headers: { cookie: "hot_modelo=M1" } }));
const where = () => db.conversation.findMany.mock.calls[0][0].where;

beforeEach(() => {
  vi.clearAllMocks();
  db.conversation.findMany.mockResolvedValue([]);
});

describe("filtros de Conversas", () => {
  it("por bot, sem sair da modelo escolhida", async () => {
    await pedir("?botId=B1");
    expect(where()).toMatchObject({ botId: "B1", bot: { modeloId: "M1" } });
    expect(where().OR).toBeUndefined();
  });

  it("bot e PIX juntos: os pedidos também são só do bot", async () => {
    db.order.findMany.mockResolvedValue([{ botId: "B1", telegramUserId: "7" }, { botId: "B1", telegramUserId: "7" }]);
    await pedir("?filter=pix_expired&botId=B1");
    expect(db.order.findMany.mock.calls[0][0].where).toMatchObject({ status: "expired", botId: "B1" });
    expect(where()).toMatchObject({ botId: "B1", OR: [{ botId: "B1", telegramUserId: { in: ["7"] } }] });
  });

  it("todos os bots: o PIX vale só no bot em que foi gerado", async () => {
    db.order.findMany.mockResolvedValue([{ botId: "B1", telegramUserId: "7" }, { botId: "B2", telegramUserId: "8" }]);
    await pedir("?filter=paid");
    expect(where().OR).toEqual([
      { botId: "B1", telegramUserId: { in: ["7"] } },
      { botId: "B2", telegramUserId: { in: ["8"] } },
    ]);
  });

  it("ninguém com PIX pendente: lista vazia", async () => {
    db.order.findMany.mockResolvedValue([]);
    db.conversation.findMany.mockResolvedValue([{ id: "c1" }]);
    expect(await (await pedir("?filter=pix_pending")).json()).toEqual([]);
  });
});

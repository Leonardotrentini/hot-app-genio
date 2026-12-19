import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { PATCH } = await import("@/app/api/bots/[id]/route");

const patch = (body: unknown) =>
  PATCH(new Request("http://x/api/bots/b1", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "b1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  db.bot.findUnique.mockResolvedValue({ id: "b1", startMediaId: null });
  db.bot.update.mockResolvedValue({ id: "b1" });
});

describe("mídia do /start pelo painel", () => {
  it("salva a mídia pronta deste bot com as opções", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m1", botId: "b1", status: "ready", telegramFileId: "f", tipo: "photo", nomeArquivo: "a.jpg" }]);
    const body = { startMessage: "Oi", startMediaId: "m1", startSpoiler: true, startApagarAposSegundos: 30 };
    expect((await patch(body)).status).toBe(200);
    expect(db.bot.update.mock.calls[0][0].data).toEqual(body);
  });
  it("recusa mídia de outro bot ou que não está pronta", async () => {
    for (const m of [{ botId: "b2", status: "ready" }, { botId: "b1", status: "pending" }]) {
      db.media.findMany.mockResolvedValue([{ id: "m1", telegramFileId: "f", tipo: "photo", ...m }]);
      expect((await patch({ startMediaId: "m1" })).status).toBe(400);
    }
    expect(db.bot.update).not.toHaveBeenCalled();
  });
  it("null tira a mídia", async () => {
    expect((await patch({ startMediaId: null })).status).toBe(200);
    expect(db.bot.update.mock.calls[0][0].data).toEqual({ startMediaId: null });
  });
});

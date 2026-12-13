import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { PATCH } = await import("@/app/api/channel-posts/route");

const patch = (body: unknown, cookie = "") =>
  PATCH(new Request("http://x/api/channel-posts", { method: "PATCH", headers: { cookie }, body: JSON.stringify(body) }));

const post = (o: Record<string, unknown> = {}) => ({
  status: "scheduled", mediaType: "video", mediaUrl: "https://x/v.mp4", mediaIdsJson: "[]",
  botId: "b1", channelId: "c1", scheduledAt: new Date(Date.now() + 86_400_000), ...o,
});

describe("trocar o canal de um post agendado", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.channelPost.findFirst.mockResolvedValue(post());
    db.channelPost.findMany.mockResolvedValue([]);
    db.channelPost.updateMany.mockResolvedValue({ count: 1 });
    db.channel.findFirst.mockResolvedValue({ id: "c2", botId: "b1", chatId: "-1002" });
  });

  it("mesmo bot: grava o novo canal, só se ainda não saiu", async () => {
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(200);
    expect(db.channelPost.updateMany).toHaveBeenCalledWith({
      where: { id: "p", status: { in: ["scheduled", "draft"] } },
      data: { channelId: "c2", botId: "b1" },
    });
  });

  it("outro bot com mídia por URL: canal e bot mudam juntos", async () => {
    db.channel.findFirst.mockResolvedValue({ id: "c2", botId: "b2", chatId: "-1002" });
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(200);
    expect(db.channelPost.updateMany.mock.calls[0][0].data).toEqual({ channelId: "c2", botId: "b2" });
  });

  it("outro bot com mídia da biblioteca: recusa", async () => {
    db.channelPost.findFirst.mockResolvedValue(post({ mediaIdsJson: '["m1"]' }));
    db.channel.findFirst.mockResolvedValue({ id: "c2", botId: "b2", chatId: "-1002" });
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(400);
    expect(db.channelPost.updateMany).not.toHaveBeenCalled();
  });

  it("biblioteca no mesmo bot: troca e avisa se a mídia já foi usada no canal novo", async () => {
    db.channelPost.findFirst.mockResolvedValue(post({ mediaIdsJson: '["m1"]' }));
    db.channelPost.findMany.mockResolvedValue([{ channelId: "c2", mediaIdsJson: '["m1"]', sentAt: new Date(), scheduledAt: null }]);
    const r = await patch({ id: "p", channelId: "c2" });
    expect(r.status).toBe(200);
    expect((await r.json()).avisos).toHaveLength(1);
  });

  it("canal sem vínculo, inexistente ou post já enviado: recusa", async () => {
    db.channel.findFirst.mockResolvedValue({ id: "c2", botId: "b1", chatId: "pending:abc" });
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(400);
    db.channel.findFirst.mockResolvedValue(null);
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(404);
    db.channelPost.findFirst.mockResolvedValue(post({ status: "sent" }));
    expect((await patch({ id: "p", channelId: "c2" })).status).toBe(409);
    expect(db.channelPost.updateMany).not.toHaveBeenCalled();
  });

  it("respeita a modelo selecionada no painel", async () => {
    await patch({ id: "p", channelId: "c2" }, "hot_modelo=m1");
    expect(db.channel.findFirst.mock.calls[0][0].where).toEqual({ id: "c2", bot: { modeloId: "m1" } });
  });
});

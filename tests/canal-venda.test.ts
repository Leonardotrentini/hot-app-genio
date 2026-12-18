import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { vincularCanalVenda } = await import("@/lib/vault");

const det = (o: Record<string, unknown> = {}) => ({
  botId: "B2", chatId: "-100VIP", title: "Thayna | VIP", type: "channel", botStatus: "administrator", canInviteUsers: true, ...o,
});

beforeEach(() => {
  vi.resetAllMocks();
  db.bot.findUnique.mockResolvedValue({ id: "B2" });
  db.bot.findMany.mockResolvedValue([{ vaultChatId: "-100COFRE" }]);
  db.channel.upsert.mockImplementation(async ({ create }: { create: object }) => ({ id: "C9", ...create }));
  db.auditLog.create.mockResolvedValue({});
});

describe("canal de venda pelo MCP", () => {
  it("cadastra o canal detectado para o bot (o mesmo canal pode ser de outro bot)", async () => {
    db.detectedChat.findUnique.mockResolvedValue(det());
    const r = await vincularCanalVenda({ botId: "B2", chatId: "-100VIP" });
    expect(r.canal).toEqual({ id: "C9", titulo: "Thayna | VIP", chatId: "-100VIP", botId: "B2" });
    expect(db.channel.upsert.mock.calls[0][0].where).toEqual({ botId_chatId: { botId: "B2", chatId: "-100VIP" } });
  });

  it("recusa sem convidar, sem admin, não detectado e cofre", async () => {
    db.detectedChat.findUnique.mockResolvedValueOnce(det({ canInviteUsers: false }));
    await expect(vincularCanalVenda({ botId: "B2", chatId: "-100VIP" })).rejects.toThrow(/convidar/);
    db.detectedChat.findUnique.mockResolvedValueOnce(det({ botStatus: "member" }));
    await expect(vincularCanalVenda({ botId: "B2", chatId: "-100VIP" })).rejects.toThrow(/administrador/);
    db.detectedChat.findUnique.mockResolvedValueOnce(null);
    await expect(vincularCanalVenda({ botId: "B2", chatId: "-100X" })).rejects.toThrow(/detectado/);
    db.detectedChat.findUnique.mockResolvedValueOnce(det({ chatId: "-100COFRE" }));
    await expect(vincularCanalVenda({ botId: "B2", chatId: "-100COFRE" })).rejects.toThrow(/cofre/);
    expect(db.channel.upsert).not.toHaveBeenCalled();
  });
});

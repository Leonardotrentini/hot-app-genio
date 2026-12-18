import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = { ...fakePrisma(), modelo: fakePrisma().bot };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/telegram", () => ({
  validateBotToken: async () => ({ id: 77, username: "novo_bot" }),
  setBotWebhook: async () => undefined,
}));
vi.mock("@/lib/crypto", () => ({ encrypt: (v: string) => v, decrypt: (v: string) => v, randomSecret: () => "s" }));
const m = await import("@/lib/modelos");
const channelsRoute = await import("@/app/api/channels/route");
const botsRoute = await import("@/app/api/bots/route");

beforeEach(() => vi.clearAllMocks());

const req = (url: string, cookie?: string) => new Request(url, { headers: cookie ? { cookie } : {} });

describe("modelo selecionada", () => {
  it("lê do cookie do seletor", () => {
    expect(m.modeloDaReq(req("http://x/api/channels", "fh_session=abc; hot_modelo=M1"))).toBe("M1");
  });
  it("query tem prioridade sobre o cookie; 'todas' desliga o filtro", () => {
    expect(m.modeloDaReq(req("http://x/api?modeloId=M2", "hot_modelo=M1"))).toBe("M2");
    expect(m.modeloDaReq(req("http://x/api?modeloId=todas", "hot_modelo=M1"))).toBeNull();
  });
  it("sem cookie, sem request (MCP antigo) = todas", () => {
    expect(m.modeloDaReq(req("http://x/api"))).toBeNull();
    expect(m.modeloDaReq(undefined)).toBeNull();
  });
  it("where por modelo, 'sem' e nenhuma", () => {
    expect(m.botWhere("M1")).toEqual({ modeloId: "M1" });
    expect(m.botWhere("sem")).toEqual({ modeloId: null });
    expect(m.botWhere(null)).toEqual({});
    expect(m.viaBot("M1")).toEqual({ bot: { modeloId: "M1" } });
    expect(m.viaBot(null)).toEqual({});
  });
});

describe("rotas filtram pela modelo", () => {
  it("canais: cookie vira filtro pelo bot", async () => {
    db.channel.findMany.mockResolvedValue([]);
    await channelsRoute.GET(req("http://x/api/channels", "hot_modelo=M1"));
    expect(db.channel.findMany.mock.calls[0][0].where).toEqual({ bot: { modeloId: "M1" } });
  });
  it("bots: sem cookie lista tudo", async () => {
    db.bot.findMany.mockResolvedValue([]);
    await botsRoute.GET(req("http://x/api/bots"));
    expect(db.bot.findMany.mock.calls[0][0].where).toEqual({});
  });
});

describe("atribuir bots", () => {
  it("move os bots para a modelo", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "b1" }, { id: "b2" }]);
    db.modelo.findUnique.mockResolvedValue({ id: "M1" });
    db.bot.updateMany.mockResolvedValue({ count: 2 });
    await expect(m.atribuirBots("M1", ["b1", "b2", "b1"])).resolves.toEqual({ atualizados: 2 });
    expect(db.bot.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["b1", "b2"] } }, data: { modeloId: "M1" } });
  });
  it("bot inexistente: erro e nada muda", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "b1" }]);
    await expect(m.atribuirBots("M1", ["b1", "zz"])).rejects.toThrow(/zz/);
    expect(db.bot.updateMany).not.toHaveBeenCalled();
  });
  it("modelo null tira da modelo", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "b1" }]);
    db.bot.updateMany.mockResolvedValue({ count: 1 });
    await m.atribuirBots(null, ["b1"]);
    expect(db.modelo.findUnique).not.toHaveBeenCalled();
    expect(db.bot.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["b1"] } }, data: { modeloId: null } });
  });
  it("excluir modelo libera os bots antes", async () => {
    db.bot.updateMany.mockResolvedValue({ count: 4 });
    await expect(m.excluirModelo("M1")).resolves.toEqual({ botsLiberados: 4 });
    expect(db.bot.updateMany).toHaveBeenCalledWith({ where: { modeloId: "M1" }, data: { modeloId: null } });
    expect(db.modelo.delete).toHaveBeenCalledWith({ where: { id: "M1" } });
  });
  it("nome repetido não cria", async () => {
    db.modelo.findFirst.mockResolvedValue({ id: "M1", nome: "Thayna" });
    await expect(m.criarModelo({ nome: " thayna " })).rejects.toThrow(/Já existe/);
  });
});

describe("visão geral", () => {
  it("canais-cofre não contam como canal da modelo", async () => {
    db.modelo.findUnique.mockResolvedValue({ id: "M1", nome: "Thayna", cor: "#fff", notas: null, ativo: true });
    db.bot.findMany.mockResolvedValue([{ id: "b1", name: "B", username: "b", isActive: true, vaultChatId: "-100cofre", funnel: null }]);
    db.channel.findMany.mockResolvedValue([]);
    db.media.groupBy.mockResolvedValue([]);
    db.flowStep.groupBy.mockResolvedValue([]);
    (db.order as unknown as { aggregate: unknown }).aggregate = vi.fn().mockResolvedValue({ _sum: { amountCents: 0 }, _count: 0 });
    await m.visaoGeral("M1");
    expect(db.channel.findMany.mock.calls[0][0].where).toMatchObject({ botId: { in: ["b1"] }, chatId: { notIn: ["-100cofre"] } });
  });
});

describe("bot novo entra na modelo selecionada", () => {
  const post = (cookie?: string) =>
    new Request("http://x/api/bots", {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: JSON.stringify({ name: "Novo", token: "123456789:ABCDEFGHIJKLMNOPQRST" }),
    });
  beforeEach(() => {
    db.bot.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "B9", ...data }));
    db.auditLog.create.mockResolvedValue({});
  });
  it("com modelo no seletor: grava a modelo", async () => {
    db.modelo.findUnique.mockResolvedValue({ id: "M1" });
    await botsRoute.POST(post("hot_modelo=M1"));
    expect(db.bot.create.mock.calls[0][0].data.modeloId).toBe("M1");
  });
  it("em 'todas' ou 'sem modelo': fica sem modelo", async () => {
    await botsRoute.POST(post());
    await botsRoute.POST(post("hot_modelo=sem"));
    expect(db.bot.create.mock.calls.map((c) => c[0].data.modeloId)).toEqual([null, null]);
  });
});

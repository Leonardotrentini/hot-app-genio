import { beforeEach, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const handleBotUpdate = vi.fn();
vi.mock("@/lib/funnel", () => ({ handleBotUpdate }));
const { POST } = await import("@/app/api/webhooks/telegram/[botId]/route");

const start = { update_id: 77, message: { text: "/start", chat: { id: 5, type: "private" }, from: { id: 5 } } };
const mandar = async (body: unknown = start) => {
  const req = new Request("http://x", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "s" }, body: JSON.stringify(body) });
  const r = await POST(req, { params: Promise.resolve({ botId: "b1" }) });
  return { status: r.status, body: await r.json() };
};
const tgErro = (error_code: number, description: string) => Object.assign(new Error(description), { error_code, description });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db.bot.findUnique.mockResolvedValue({ id: "b1", isActive: true, webhookSecret: "s" });
  db.$executeRaw.mockResolvedValue(1);
  db.lead.updateMany.mockResolvedValue({ count: 1 });
  handleBotUpdate.mockResolvedValue(undefined);
});

it("bot bloqueado (403): responde 200, marca o lead e cancela os envios dele", async () => {
  handleBotUpdate.mockRejectedValue(tgErro(403, "Forbidden: bot was blocked by the user"));
  expect(await mandar()).toEqual({ status: 200, body: { ok: true, blocked: true } });
  expect(db.lead.updateMany.mock.calls[0][0]).toMatchObject({ where: { botId: "b1", telegramUserId: "5" }, data: { status: "blocked" } });
  expect(db.followUp.updateMany.mock.calls[0][0]).toMatchObject({ where: { telegramUserId: "5", status: "pending" }, data: { status: "cancelled" } });
});

it("403 num clique marca quem clicou; num grupo não marca ninguém", async () => {
  handleBotUpdate.mockRejectedValue(tgErro(403, "Forbidden"));
  await mandar({ update_id: 1, callback_query: { from: { id: 9 }, message: { chat: { id: 9, type: "private" } } } });
  expect(db.lead.updateMany.mock.calls[0][0].where.telegramUserId).toBe("9");
  db.lead.updateMany.mockClear();
  expect((await mandar({ update_id: 2, message: { chat: { id: -100, type: "supergroup" } } })).status).toBe(200);
  expect(db.lead.updateMany).not.toHaveBeenCalled();
});

it("erro ao marcar o bloqueio não vira 500", async () => {
  handleBotUpdate.mockRejectedValue(tgErro(403, "Forbidden"));
  db.lead.updateMany.mockRejectedValue(new Error("banco"));
  expect((await mandar()).status).toBe(200);
});

it("400 que não adianta repetir: 200", async () => {
  for (const d of ["chat not found", "user is deactivated", "query is too old and response timeout expired", "message is not modified"]) {
    handleBotUpdate.mockRejectedValue(tgErro(400, `Bad Request: ${d}`));
    expect((await mandar()).status).toBe(200);
  }
});

it("erro passageiro continua 500 e solta a trava para o reenvio ser processado", async () => {
  for (const e of [new Error("fetch failed"), tgErro(429, "Too Many Requests"), tgErro(502, "Bad Gateway"), tgErro(400, "can't parse entities")]) {
    db.trava.deleteMany.mockClear();
    handleBotUpdate.mockRejectedValue(e);
    expect((await mandar()).status).toBe(500);
    expect(db.trava.deleteMany).toHaveBeenCalledWith({ where: { id: "upd:b1:77" } });
  }
});

it("update repetido é ignorado; banco fora do ar não segura o update", async () => {
  db.$executeRaw.mockResolvedValue(0);
  expect(await mandar()).toEqual({ status: 200, body: { ok: true, repetido: true } });
  expect(handleBotUpdate).not.toHaveBeenCalled();
  db.$executeRaw.mockRejectedValue(new Error("banco"));
  expect((await mandar()).status).toBe(200);
  expect(handleBotUpdate).toHaveBeenCalledTimes(1);
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, json } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({
  prisma: { ...db, paymentSettings: { upsert: async () => ({ amplopayPublicKey: "p", amplopaySecretEnc: null, mockPayments: false }) } },
}));
vi.stubEnv("AMPLOPAY_SECRET_KEY", "s");
vi.stubEnv("AMPLOPAY_WEBHOOK_TOKEN", "token-certo");
afterAll(() => vi.unstubAllEnvs());
const http = vi.fn();
vi.stubGlobal("fetch", http);
const api = { sendMessage: vi.fn(), answerCallbackQuery: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
vi.mock("@/lib/events", async (orig) => ({ ...(await orig<object>()), registrarEvento: vi.fn() }));

const { consultarTransacao } = await import("@/lib/amplopay");
const { confirmarAvisados, conferirPedidos } = await import("@/lib/confirmar-pagamento");
const { expirePendingOrdersAndDownsell, handleBotUpdate } = await import("@/lib/funnel");
const { POST } = await import("@/app/api/webhooks/amplopay/route");

const limite = () => json({ error: {} }, { status: 429, headers: { "retry-after": "40" } });
const status = (s: string) => () => json({ status: s });
const daqui = (min: number) => new Date(Date.now() + min * 60_000);
const pedido = (o: object = {}) => ({ id: "o1", botId: "b1", telegramUserId: "5", status: "pending", provider: "amplopay", amplopayId: "t1", amountCents: 1250, expiresAt: daqui(-1), downsellSentAt: null, ...o });
/** ids gravados em travas (pausa, fila de conferência, visto) */
const marcadas = () => db.trava.upsert.mock.calls.map((c) => (c[0].where as { id: string }).id);
/** Pagos: markOrderPaid começa mudando o pedido para "paid" (count 0 = para aí, sem entrega no teste). */
const pagos = () => db.order.updateMany.mock.calls.filter((c) => c[0].data.status === "paid").map((c) => c[0].where.id);
const vencidos = () => db.order.updateMany.mock.calls.filter((c) => c[0].data.status === "expired").map((c) => c[0].where.id);
const naFila = (...ids: string[]) => db.trava.findMany.mockResolvedValue(ids.map((id) => ({ id: `conferir:${id}`, expiresAt: daqui(60) })));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  http.mockReset();
  api.answerCallbackQuery.mockResolvedValue(true);
  db.trava.findUnique.mockResolvedValue(null);
  db.trava.findMany.mockResolvedValue([]);
  db.order.findMany.mockResolvedValue([]);
  db.order.updateMany.mockResolvedValue({ count: 0 });
  db.order.findUnique.mockResolvedValue(pedido());
  db.order.findFirst.mockResolvedValue(pedido());
  db.bot.findUnique.mockResolvedValue({ id: "b1", tokenEnc: "x", isActive: true });
});

describe("consulta", () => {
  it("separa resposta, limite, queda e pedido com problema", async () => {
    http.mockImplementation(status("PENDING"));
    expect(await consultarTransacao("t")).toEqual({ ok: true, status: "PENDING" });
    http.mockImplementation(limite);
    expect(await consultarTransacao("t")).toMatchObject({ ok: false, pausaMs: 41_000 });
    http.mockImplementation(() => json({}, { status: 502 }));
    expect(await consultarTransacao("t")).toMatchObject({ ok: false, pausaMs: 30_000 });
    http.mockRejectedValue(new Error("rede"));
    expect(await consultarTransacao("t")).toMatchObject({ ok: false, pausaMs: 30_000 });
    http.mockReset().mockImplementation(() => json({}, { status: 404 }));
    expect(await consultarTransacao("t")).toEqual({ ok: false, motivo: "HTTP 404" });
  });
});

describe("vencimento", () => {
  it("limite no meio: o confirmado vence, os outros continuam pendentes e não há mais consultas", async () => {
    db.order.findMany.mockResolvedValue([pedido(), pedido({ id: "o2" }), pedido({ id: "o3" })]);
    http.mockImplementationOnce(status("PENDING")).mockImplementation(limite);
    db.trava.findUnique.mockImplementation(async () => (marcadas().includes("amplo:pausa") ? { expiresAt: daqui(1) } : null));
    await expirePendingOrdersAndDownsell();
    expect(vencidos()).toEqual(["o1"]);
    expect(http).toHaveBeenCalledTimes(2);
  });
  it("pago em cima da hora é entregue, não vence", async () => {
    db.order.findMany.mockResolvedValue([pedido()]);
    http.mockImplementation(status("COMPLETED"));
    await expirePendingOrdersAndDownsell();
    expect(pagos()).toEqual(["o1"]);
    expect(vencidos()).toEqual([]);
  });
  it("24 h sem resposta: vence assim mesmo", async () => {
    db.order.findMany.mockResolvedValue([pedido({ expiresAt: daqui(-25 * 60) })]);
    http.mockImplementation(limite);
    await expirePendingOrdersAndDownsell();
    expect(vencidos()).toEqual(["o1"]);
  });
});

describe("fila de quem avisou que pagou", () => {
  const jaPaguei = () => handleBotUpdate("b1", { callback_query: { id: "c", data: "verify:o1", from: { id: 5 }, message: { chat: { id: 5, type: "private" } } } });

  it("“Já paguei” no limite entra na fila; com resposta PENDING, não", async () => {
    http.mockImplementation(limite);
    await jaPaguei();
    expect(marcadas()).toContain("conferir:o1");
    db.trava.upsert.mockClear();
    http.mockImplementation(status("PENDING"));
    await jaPaguei();
    expect(marcadas()).not.toContain("conferir:o1");
  });
  it("cron: pago sai da fila e é entregue, mesmo já vencido", async () => {
    naFila("o1");
    db.order.findUnique.mockResolvedValue(pedido({ status: "expired" }));
    http.mockImplementation(status("COMPLETED"));
    expect(await confirmarAvisados()).toEqual({ fila: 1, pagos: 1 });
    expect(pagos()).toEqual(["o1"]);
    expect(db.trava.deleteMany).toHaveBeenCalledWith({ where: { id: "conferir:o1" } });
  });
  it("cron no limite: a fila fica para a próxima rodada", async () => {
    naFila("o1", "o2");
    http.mockImplementation(limite);
    expect(await confirmarAvisados()).toEqual({ fila: 2, pagos: 0 });
    expect(http).toHaveBeenCalledTimes(1);
    expect(db.trava.deleteMany).not.toHaveBeenCalled();
  });
});

it("conferência geral: pendentes antes, no máximo 3 vencidos, e pula os vistos há pouco", async () => {
  db.order.findMany.mockResolvedValue([...["v1", "v2", "v3", "v4", "v5"].map((id) => pedido({ id, amplopayId: id, status: "expired" })), pedido({ id: "p1", amplopayId: "p1" })]);
  db.trava.findMany.mockResolvedValue([{ id: "visto:v1" }]);
  http.mockImplementation(status("PENDING"));
  await conferirPedidos();
  expect(http.mock.calls.map((c) => new URL(c[0]).searchParams.get("id"))).toEqual(["p1", "v2", "v3", "v4"]);
});

describe("webhook da AmploPay", () => {
  const avisar = async (body: object, token = "") => {
    const r = await POST(new Request("http://x", { method: "POST", headers: token ? { "x-amplopay-token": token } : {}, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  const pago = { event: "TRANSACTION_PAID", transaction: { id: "t1", status: "COMPLETED" } };

  it("com o token: entrega sem consultar", async () => {
    expect((await avisar(pago, "token-certo")).body.delivered).toBe(true);
    expect(pagos()).toEqual(["o1"]);
    expect(http).not.toHaveBeenCalled();
  });
  it("sem o token e no limite: 202 e fila, sem liberar nada", async () => {
    http.mockImplementation(limite);
    expect(await avisar(pago)).toEqual({ status: 202, body: { ok: true, conferindo: true } });
    expect(marcadas()).toContain("conferir:o1");
    expect(pagos()).toEqual([]);
  });
  it("sem o token: consulta a cobrança do nosso pedido, não o id do aviso", async () => {
    http.mockImplementation(async (u: string) => json({ status: u.includes("paga-de-outro") ? "COMPLETED" : "PENDING" }));
    expect((await avisar({ event: "TRANSACTION_PAID", transaction: { id: "paga-de-outro", identifier: "hot_x" } })).status).toBe(202);
    expect(new URL(http.mock.calls[0][0]).searchParams.get("id")).toBe("t1");
    expect(pagos()).toEqual([]);
  });
  it("sem o token: aviso que não é de pagamento continua recusado", async () => {
    expect((await avisar({ event: "TRANSACTION_CREATED", transaction: { id: "t1", status: "PENDING" } })).status).toBe(401);
  });
});

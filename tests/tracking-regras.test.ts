import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v }));
vi.mock("@/lib/security", () => ({ assertSafeExternalUrl: (u: string) => u }));
const { dispararConversao, limparIp } = await import("@/lib/tracking");
const { GET: go } = await import("@/app/go/[slug]/route");

const TESTE = "999001";
const T0 = Date.parse("2026-12-22T12:00:00Z");
const H = 3600_000;
const http = vi.fn();
type Log = Record<string, unknown> & { createdAt: Date };
let logs: Log[];
let travas: Map<string, number>;
const PIXEL = { id: "P1", pixelId: "123456", tokenEnc: "t", evStart: "Lead", evEntrou: "E", evX1: "x1", evPix: "InitiateCheckout", evCompra: "Purchase", webhookUrl: "https://hook.test/x" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("INSIGHTS_TEST_IDS", TESTE);
  vi.stubGlobal("fetch", http);
  http.mockImplementation(async () => new Response("{}"));
  logs = [];
  travas = new Map();
  db.trackingLog.create.mockImplementation(async ({ data }: { data: object }) => void logs.push({ createdAt: new Date(), ...data } as Log));
  db.trackingLog.findFirst.mockImplementation(async ({ where: { createdAt, ...w } }: { where: Record<string, unknown> & { createdAt: { gt?: Date; gte?: Date } } }) =>
    logs.find((l) => Object.entries(w).every(([k, v]) => l[k] === v) && (createdAt.gt ? l.createdAt > createdAt.gt : l.createdAt >= createdAt.gte!)) ?? null);
  db.$executeRaw.mockImplementation(async (_s: unknown, id: string, ate: Date) => {
    if ((travas.get(id) ?? 0) > Date.now()) return 0;
    travas.set(id, ate.getTime());
    return 1;
  });
  db.trava.deleteMany.mockImplementation(async ({ where }: { where: { id: string } }) => ({ count: Number(travas.delete(where.id)) }));
  db.trackingClick.findFirst.mockResolvedValue(null);
  db.trackingPixel.findMany.mockResolvedValue([PIXEL]);
  db.bot.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({ name: where.id, username: where.id, modeloId: "M1", modelo: { nome: "M" } }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const pix = (orderId: string, telegramUserId = "42", botId = "b1") => dispararConversao({ tipo: "pix_gerado", botId, telegramUserId, orderId, valorCents: 1990 });
const compra = (orderId: string, telegramUserId = "42") => dispararConversao({ tipo: "compra", botId: "b1", telegramUserId, orderId, valorCents: 1990 });
const capi = () => http.mock.calls.filter((c) => String(c[0]).includes("graph.facebook")).map((c) => JSON.parse(c[1].body).data[0]);
const ignorados = () => logs.filter((l) => l.destino === "ignorado").map((l) => [l.eventId, l.resposta]);

describe("conta de teste", () => {
  it("nada sai, nem CAPI nem webhook, e fica registrado", async () => {
    await dispararConversao({ tipo: "start", botId: "b1", telegramUserId: TESTE });
    await pix("o1", TESTE);
    await compra("o1", TESTE);
    expect(http).not.toHaveBeenCalled();
    expect(logs).toHaveLength(3);
    expect(logs.every((l) => l.resposta === "ignorado: teste" && l.ok === false)).toBe(true);
  });
  it("os outros continuam indo para os dois destinos", async () => {
    await compra("o1");
    expect(logs.map((l) => [l.destino, l.ok])).toEqual([["capi", true], ["webhook", true]]);
  });
});

describe("InitiateCheckout: um por lead e bot a cada 24 h", () => {
  it("PIX novo dentro da janela não gera evento em nenhum destino", async () => {
    await pix("o1");
    vi.setSystemTime(T0 + 23 * H);
    await pix("o2");
    expect(capi().map((e) => e.event_id)).toEqual(["pix_o1"]);
    expect(http).toHaveBeenCalledTimes(2); // CAPI e webhook do primeiro
    expect(ignorados()).toEqual([["pix_o2", "ignorado: repetido"]]);
  });
  it("a janela conta do último enviado: o ignorado não a renova", async () => {
    await pix("o1");
    vi.setSystemTime(T0 + 20 * H);
    await pix("o2");
    vi.setSystemTime(T0 + 24 * H);
    await pix("o3");
    expect(capi().map((e) => e.event_id)).toEqual(["pix_o1", "pix_o3"]);
  });
  it("outro lead e outro bot têm a própria janela", async () => {
    await pix("o1");
    await pix("o2", "43");
    await pix("o3", "42", "b2");
    expect(capi()).toHaveLength(3);
  });
  it("dois PIX ao mesmo tempo: só um sai", async () => {
    await Promise.all([pix("o1"), pix("o2")]);
    expect(capi()).toHaveLength(1);
    expect(ignorados()).toHaveLength(1);
  });
  it("se o Meta recusou o primeiro, o próximo PIX pode ir", async () => {
    http.mockImplementationOnce(async () => new Response("{}", { status: 400 }));
    await pix("o1");
    await pix("o2");
    expect(capi().map((e) => e.event_id)).toEqual(["pix_o1", "pix_o2"]);
  });
  it("Purchase continua um por pedido pago", async () => {
    await pix("o1");
    await compra("o1");
    await compra("o2");
    await compra("o2");
    expect(capi().map((e) => e.event_id)).toEqual(["pix_o1", "compra_o1", "compra_o2"]);
  });
});

describe("IP do Lead", () => {
  const V6 = "2804:14c:5bb1:8d2f::1a2b";
  const clique = (o: object) => ({ id: "clique123456", linkId: null, telegramUserId: "42", ip: V6, userAgent: "iPhone", fbc: "fb.1.1.A", createdAt: new Date(), ...o });
  const lead = async (o: object) => {
    db.trackingClick.findUnique.mockResolvedValue(clique(o));
    await dispararConversao({ tipo: "start", botId: "b1", telegramUserId: "42", clickId: "clique123456" });
    return capi()[0].user_data;
  };

  it("IPv6 vai como veio do clique", async () => {
    expect((await lead({})).client_ip_address).toBe(V6);
  });
  it("clique de outro lead não empresta IP, navegador nem anúncio", async () => {
    const u = await lead({ telegramUserId: "77" });
    for (const k of ["client_ip_address", "client_user_agent", "fbc"]) expect(u).not.toHaveProperty(k);
    expect(logs[0].clickId).toBeNull();
  });
  it("valor que não é IP não é enviado", async () => {
    expect(await lead({ ip: "unknown" })).not.toHaveProperty("client_ip_address");
  });
  it("limparIp", () => {
    expect([V6, " 1.2.3.4 ", `[${V6}]:443`, "1.2.3.4:5678", "::ffff:1.2.3.4", "999.1.1.1", "", null].map(limparIp)).toEqual([V6, "1.2.3.4", V6, "1.2.3.4", "1.2.3.4", null, null, null]);
  });
  it("o /go grava o IPv6 inteiro, e só o do visitante", async () => {
    db.smartLink.findUnique.mockResolvedValue({ id: "L1", slug: "s", isActive: true, botId: "b1", botIdsJson: "[]" });
    db.smartLink.update.mockResolvedValue({});
    db.bot.findFirst.mockResolvedValue({ id: "b1", username: "b1" });
    await go(new Request("https://p.app/go/s", { headers: { "x-forwarded-for": `${V6}, 10.0.0.1` } }), { params: Promise.resolve({ slug: "s" }) });
    expect(db.trackingClick.create.mock.calls[0][0].data.ip).toBe(V6);
  });
});

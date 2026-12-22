import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v }));

const { dispararConversao } = await import("@/lib/tracking");
const { GET: go } = await import("@/app/go/[slug]/route");
const { eventoPadrao, explicarErroMeta } = await import("@/lib/meta-eventos");

const http = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", http);
  http.mockReset().mockImplementation(async () => new Response("{}"));
  db.$executeRaw.mockResolvedValue(1);
  db.trackingLog.findFirst.mockResolvedValue(null);
  db.trackingClick.findFirst.mockResolvedValue(null);
  db.smartLink.update.mockResolvedValue({});
  db.bot.findUnique.mockResolvedValue({ id: "b1", name: "Tami", username: "tami_bot", modeloId: "M1", modelo: { nome: "Tami" } });
  db.bot.findFirst.mockResolvedValue({ id: "b1", username: "tami_bot" });
  db.smartLink.findUnique.mockResolvedValue({ id: "L1", slug: "tami", name: "LP", isActive: true, botId: "b1", botIdsJson: "[]" });
  db.trackingPixel.findMany.mockResolvedValue([{ id: "P1", pixelId: "123456", tokenEnc: "t", evStart: "Lead", evEntrou: "E", evX1: "x1", evPix: "InitiateCheckout", evCompra: "Purchase" }]);
});
afterEach(() => vi.unstubAllGlobals());

const compra = () => dispararConversao({ tipo: "compra", botId: "b1", telegramUserId: "42", orderId: "o1", valorCents: 1063 });
const gravado = () => db.trackingLog.create.mock.calls.map((c) => c[0].data);

describe("envio ao Meta", () => {
  it("o que já chegou não vai de novo", async () => {
    db.trackingLog.findFirst.mockResolvedValue({ id: "x" });
    await compra();
    expect(http).not.toHaveBeenCalled();
    expect(db.trackingLog.findFirst.mock.calls[0][0].where).toMatchObject({ pixelRowId: "P1", eventId: "compra_o1", ok: true });
  });
  it("dois avisos ao mesmo tempo: só um envia", async () => {
    db.$executeRaw.mockResolvedValueOnce(1).mockResolvedValue(0);
    await Promise.all([compra(), compra()]);
    expect(http).toHaveBeenCalledTimes(1);
  });
  it("queda do Meta: tenta mais uma vez e grava só o resultado final", async () => {
    http.mockRejectedValueOnce(new Error("rede")).mockResolvedValueOnce(new Response("{}"));
    await compra();
    expect(http).toHaveBeenCalledTimes(2);
    expect(gravado()).toMatchObject([{ ok: true, eventName: "Purchase", valorCents: 1063 }]);
  });
  it("recusa (token errado): não insiste e solta a trava para a próxima", async () => {
    http.mockImplementation(async () => new Response('{"error":{"code":190}}', { status: 400 }));
    await compra();
    expect(http).toHaveBeenCalledTimes(1);
    expect(gravado()[0]).toMatchObject({ ok: false, httpStatus: 400 });
    expect(db.trava.deleteMany).toHaveBeenCalledWith({ where: { id: "conv:P1:compra_o1" } });
  });
});

describe("clique no /go", () => {
  const abrir = async (q: string) =>
    new URL((await go(new Request(`https://p.app/go/tami?${q}`, { headers: { "user-agent": "iPhone", "x-forwarded-for": "1.2.3.4" } }), { params: Promise.resolve({ slug: "tami" }) })).headers.get("location")!).searchParams.get("start");

  it("toque duplo reaproveita o clique e não conta de novo", async () => {
    db.trackingClick.findFirst.mockResolvedValue({ id: "abc123abc123" });
    expect(await abrir("fbclid=F")).toBe("c_abc123abc123");
    expect(db.trackingClick.create).not.toHaveBeenCalled();
    expect(db.smartLink.update).not.toHaveBeenCalled();
  });
  it("sem fbclid nem fbp, não junta pessoas do mesmo IP", async () => {
    await abrir("utm_source=x");
    expect(db.trackingClick.findFirst).not.toHaveBeenCalled();
    expect(db.trackingClick.create).toHaveBeenCalledTimes(1);
  });
  it("UTM codificada duas vezes volta ao normal; a certa não muda", async () => {
    await abrir(`utm_campaign=${encodeURIComponent("LEAD+-+X1+%E2%80%94+C%C3%B3pia")}&utm_content=${encodeURIComponent("50% off + bônus")}`);
    expect(db.trackingClick.create.mock.calls[0][0].data).toMatchObject({ utmCampaign: "LEAD - X1 — Cópia", utmContent: "50% off + bônus" });
  });
});

it("explica a recusa do Meta e separa eventos padrão", () => {
  expect(explicarErroMeta('{"error":{"message":"x","code":100,"error_subcode":33}}')).toMatch(/não tem acesso a este pixel/);
  expect(explicarErroMeta('{"error":{"message":"x","code":190,"cort')).toMatch(/venceu/);
  expect(explicarErroMeta(null)).toMatch(/não respondeu/);
  expect([eventoPadrao("Lead"), eventoPadrao("Start_Tami")]).toEqual([true, false]);
});

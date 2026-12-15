import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));
const x1 = await import("@/lib/x1");
const { valorParaCentavos } = await import("@/components/x1-section");

const COD = "ab12cd34ef56";
const conta = { id: "A1", nome: "Thayna x1", username: "thayna", botId: "B1", businessConnectionId: "bc1", mensagem: "Oi!" };
const buscar = vi.fn();
const msg = (text: string, from = 42) => ({
  business_message: { business_connection_id: "bc1", chat: { id: 42 }, from: { id: from, first_name: "João" }, text },
});

/** Eventos enviados ao Meta (fetch falso). */
const enviados = () =>
  vi.mocked(fetch).mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)).data[0]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  db.x1Account.findUnique.mockResolvedValue(conta);
  db.x1Conversa.createMany.mockResolvedValue({ count: 1 });
  db.x1Conversa.updateMany.mockResolvedValue({ count: 1 });
  db.trackingClick.findUnique.mockResolvedValue({ id: COD, linkId: "L1", telegramUserId: "42", fbc: "fb.1.1.X", createdAt: new Date() });
  db.smartLink.findUnique.mockResolvedValue({ x1AccountId: "A1", trackingPixelId: null, name: "x1 Thayna" });
  db.bot.findUnique.mockResolvedValue({ name: "Bot", username: "bot", modeloId: "M1", modelo: { nome: "Thayna" } });
  db.trackingPixel.findMany.mockResolvedValue([
    { id: "P1", pixelId: "123456", tokenEnc: "t", evStart: "S", evEntrou: "E", evX1: "Contact", evPix: "InitiateCheckout", evCompra: "Purchase" },
  ]);
});

describe("link do x1", () => {
  it("o código que vai na mensagem é o mesmo lido na volta", () => {
    const u = new URL(x1.linkX1({ username: "thayna", mensagem: "Oi & olá!" }, COD));
    expect(u.pathname).toBe("/thayna");
    expect(x1.clickIdDoTexto(u.searchParams.get("text"))).toBe(COD);
  });
  it("não confunde texto comum com código", () => {
    expect(x1.clickIdDoTexto("oi abc_ab12cd34ef56")).toBeNull();
    expect(x1.clickIdDoTexto("c_curto")).toBeNull();
    expect(x1.clickIdDoTexto(null)).toBeNull();
  });
  it("aceita @, link e maiúsculas no nome da conta", () => {
    expect(x1.normUsername(" https://t.me/Thayna ")).toBe("thayna");
    expect(x1.normUsername("@Thayna")).toBe("thayna");
  });
});

describe("mensagem recebida", () => {
  it("com código: liga o clique e dispara a conversa", async () => {
    expect(await x1.tratarUpdateX1("B1", msg(`Oi! (cód. c_${COD})`), buscar)).toBe(true);
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0]).toMatchObject({ event_name: "Contact", event_id: `x1_A1_${COD}`, user_data: { fbc: "fb.1.1.X" } });
  });
  it("sem código: registra, mas não dispara", async () => {
    await x1.tratarUpdateX1("B1", msg("oi"), buscar);
    expect(db.x1Conversa.createMany).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("mensagem da própria conta é ignorada", async () => {
    await x1.tratarUpdateX1("B1", msg(`c_${COD}`, 999), buscar);
    expect(db.x1Conversa.createMany).not.toHaveBeenCalled();
  });
  it("código repetido, de outra pessoa ou de outra conta não dispara", async () => {
    db.x1Conversa.updateMany.mockResolvedValueOnce({ count: 0 });
    await x1.tratarUpdateX1("B1", msg(`c_${COD}`), buscar);
    db.trackingClick.findUnique.mockResolvedValue({ id: COD, linkId: "L1", telegramUserId: "77" });
    await x1.tratarUpdateX1("B1", msg(`c_${COD}`), buscar);
    db.smartLink.findUnique.mockResolvedValue({ x1AccountId: "OUTRA" });
    await x1.tratarUpdateX1("B1", msg(`c_${COD}`), buscar);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("conta desconhecida: nada é gravado", async () => {
    db.x1Account.findUnique.mockResolvedValue(null);
    db.x1Account.count.mockResolvedValue(0);
    expect(await x1.tratarUpdateX1("B1", msg("oi"), buscar)).toBe(true);
    expect(buscar).not.toHaveBeenCalled();
    expect(db.x1Conversa.createMany).not.toHaveBeenCalled();
  });
  it("update comum não é de x1", async () => {
    expect(await x1.tratarUpdateX1("B1", {}, buscar)).toBe(false);
  });
});

describe("venda no x1", () => {
  beforeEach(() => {
    db.x1Venda.findUnique.mockResolvedValue({
      id: "V1", valorCents: 4990, conversa: { accountId: "A1", telegramUserId: `cod:${COD}`, clickId: COD, account: conta },
    });
  });
  it("compra sai uma vez só, com valor e sem id inventado", async () => {
    db.x1Venda.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await x1.marcarPagoX1("V1")).toBe(true);
    expect(await x1.marcarPagoX1("V1")).toBe(false);
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0]).toMatchObject({ event_name: "Purchase", custom_data: { value: 49.9, currency: "BRL", atendimento: "x1" } });
    expect(enviados()[0].user_data.external_id).toBeUndefined();
  });
  it("valor digitado vira centavos", () => {
    expect(valorParaCentavos("49,90")).toBe(4990);
    expect(valorParaCentavos("49.90")).toBe(4990);
    expect(valorParaCentavos("R$ 1.234,50")).toBe(123450);
    expect(valorParaCentavos("1.500")).toBe(150000);
    expect(valorParaCentavos("abc")).toBeNull();
    expect(valorParaCentavos("0")).toBeNull();
  });
});

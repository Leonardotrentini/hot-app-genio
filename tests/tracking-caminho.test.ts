import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));
const api = { createChatInviteLink: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));

const { GET: go } = await import("@/app/go/[slug]/route");
const { POST: criarConta } = await import("@/app/api/tracking/x1/route");
const { handleBotUpdate } = await import("@/lib/funnel");
const { registrarPixPago, registrarStart } = await import("@/lib/events");
const { dispararConversao } = await import("@/lib/tracking");

/** Guarda o clique como o banco faria, para seguir a mesma pessoa do anúncio até a compra. */
let clique: Record<string, unknown> | null;
const enviados = () => vi.mocked(fetch).mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)).data[0]);
const entrou = (nome?: string, chatId = "-100") =>
  handleBotUpdate("b1", {
    chat_member: { chat: { id: chatId }, old_chat_member: { status: "left" }, new_chat_member: { status: "member", user: { id: 42 } }, ...(nome ? { invite_link: { name: nome } } : {}) },
  });
const abrir = (slug: string) =>
  go(new Request(`https://p.app/go/${slug}?fbclid=ABC&utm_campaign=camp1`, { headers: { "user-agent": "iPhone", "x-forwarded-for": "1.2.3.4" } }), { params: Promise.resolve({ slug }) });

beforeEach(() => {
  vi.resetAllMocks();
  clique = null;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  for (const m of Object.values(db)) if (typeof m === "object") { (m as { findMany: ReturnType<typeof vi.fn> }).findMany.mockResolvedValue([]); (m as { count: ReturnType<typeof vi.fn> }).count.mockResolvedValue(0); }
  db.trackingClick.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => (clique = { telegramUserId: null, createdAt: new Date(), ...data }));
  db.trackingClick.update.mockImplementation(async ({ data }: { data: object }) => Object.assign(clique!, data));
  db.trackingClick.updateMany.mockImplementation(async ({ data }: { data: object }) => { if (clique && !clique.telegramUserId) Object.assign(clique, data); return { count: 1 }; });
  db.trackingClick.findUnique.mockImplementation(async () => clique);
  db.trackingClick.findFirst.mockImplementation(async ({ where }: { where: { telegramUserId: string } }) => (clique?.telegramUserId === where.telegramUserId ? clique : null));
  db.smartLink.update.mockResolvedValue({});
  db.bot.findUnique.mockResolvedValue({ id: "b1", name: "Tamires OFICIAL", username: "tami_x1_bot", tokenEnc: "t", isActive: true, modeloId: "M1", modelo: { nome: "Tamires" } });
  db.bot.findFirst.mockResolvedValue({ id: "b1", username: "tami_x1_bot" });
  const canal = { id: "C1", title: "Prévias", chatId: "-100", botId: "b1", inviteLink: null, bot: { tokenEnc: "t" } };
  db.channel.findUnique.mockResolvedValue(canal);
  db.channel.findFirst.mockResolvedValue(canal);
  db.channel.findMany.mockResolvedValue([{ id: "C1" }]);
  db.event.count.mockResolvedValue(1);
  db.trackingPixel.findMany.mockResolvedValue([
    { id: "P1", pixelId: "123456", tokenEnc: "t", evStart: "Start_{bot}", evEntrou: "EntrouGrupo", evX1: "x1", evPix: "InitiateCheckout", evCompra: "Purchase" },
  ]);
  api.createChatInviteLink.mockImplementation(async () => ({ invite_link: "https://t.me/+abc" }));
});

describe("anúncio → prévias → bot → PIX → compra", () => {
  it("todos os eventos saem com o mesmo anúncio, e a compra com o valor", async () => {
    db.smartLink.findUnique.mockResolvedValue({ id: "L1", slug: "previas", name: "LP", isActive: true, channelId: "C1", botIdsJson: "[]" });
    const r = await abrir("previas");
    expect(r.headers.get("location")).toBe("https://t.me/+abc");

    await entrou(api.createChatInviteLink.mock.calls[0][1].name);
    await registrarStart({ botId: "b1", telegramUserId: "42", text: "/start previa" });
    const pedido = { id: "o1", botId: "b1", telegramUserId: "42" };
    await dispararConversao({ tipo: "pix_gerado", botId: "b1", telegramUserId: "42", orderId: "o1", valorCents: 1990 });
    await registrarPixPago({ ...pedido, amountCents: 1990, type: "principal", planId: "p1", createdAt: new Date(), paidAt: new Date() });

    const ev = enviados();
    expect(ev.map((e) => e.event_name)).toEqual(["EntrouGrupo", "Start_Tamires_OFICIAL", "InitiateCheckout", "Purchase"]);
    for (const e of ev) {
      expect(e.user_data.fbc).toMatch(/^fb\.1\.\d+\.ABC$/);
      expect(e.user_data.client_ip_address).toBe("1.2.3.4");
      expect(e.custom_data.utm_campaign).toBe("camp1");
    }
    expect(ev[2].custom_data).toMatchObject({ value: 19.9, currency: "BRL" });
    expect(ev[3].custom_data).toMatchObject({ value: 19.9, currency: "BRL", order_id: "o1" });
    expect(new Set(ev.map((e) => e.event_id)).size).toBe(4);
  });

  it("anúncio direto no bot do x1: conta o start desse bot", async () => {
    db.smartLink.findUnique.mockResolvedValue({ id: "L2", slug: "x1", name: "x1", isActive: true, botId: "b1", botIdsJson: "[]" });
    const destino = new URL((await abrir("x1")).headers.get("location")!);
    expect(destino.pathname).toBe("/tami_x1_bot");
    await registrarStart({ botId: "b1", telegramUserId: "42", text: `/start ${destino.searchParams.get("start")}` });
    expect(enviados()).toHaveLength(1);
    expect(enviados()[0]).toMatchObject({ event_name: "Start_Tamires_OFICIAL", action_source: "website" });
  });
});

describe("entrou no grupo", () => {
  it("entrada orgânica no grupo aberto conta", async () => {
    await entrou();
    expect(enviados().map((e) => e.event_name)).toEqual(["EntrouGrupo"]);
  });
  it("canal de plano (VIP) e cofre não contam", async () => {
    db.plan.count.mockResolvedValue(1);
    await entrou();
    db.plan.count.mockResolvedValue(0);
    db.bot.count.mockResolvedValue(1);
    await entrou();
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("cadastrar um @ de bot como conta pessoal explica o que fazer", async () => {
  const r = await criarConta(new Request("https://p.app", { method: "POST", body: JSON.stringify({ nome: "x", username: "@Tamires_gomess_x1_bot", botId: "b1" }) }));
  expect(r.status).toBe(400);
  expect((await r.json()).error).toContain("destino “Bot”");
});

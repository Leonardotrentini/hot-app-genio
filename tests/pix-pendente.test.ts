import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: { ...db, pixSettings: { upsert: async () => pixCfg }, offer: { findFirst: async () => null } } }));
const pixCfg = { instructionMessage: "Pix {value}", humanizedMode: true, copyLabel: "Copie", disableQr: false, verifyButton: "Já paguei", copyButton: "Copiar", expireMessage: "Vence em {minutes} min" };

/** Ordem do que aconteceu, para conferir que o lead recebe o PIX antes do resto. */
const passos: string[] = [];
const api = { sendMessage: vi.fn(), sendPhoto: vi.fn(), answerCallbackQuery: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
vi.mock("@/lib/events", async (orig) => ({ ...(await orig<object>()), registrarEvento: vi.fn(async (e: { tipo: string }) => void passos.push(e.tipo)) }));
vi.mock("@/lib/tracking", async (orig) => ({ ...(await orig<object>()), dispararConversao: vi.fn(async () => void passos.push("capi")) }));
vi.mock("@/lib/pix-recovery", async (orig) => ({ ...(await orig<object>()), scheduleRecovery: vi.fn(async () => void passos.push("cadencia")) }));
const createPixCharge = vi.fn();
vi.mock("@/lib/amplopay", async (orig) => ({ ...(await orig<object>()), createPixCharge }));

const { handleBotUpdate } = await import("@/lib/funnel");

const MIN = 60_000;
const daqui = (min: number) => new Date(Date.now() + min * MIN);
const pedido = (o: object = {}) => ({ id: "o1", type: "principal", amountCents: 1990, pixCopyPaste: "PIX-ANTIGO", pixQrImageUrl: "https://qr/1", createdAt: daqui(-5), expiresAt: daqui(25), ...o });
const clicar = (data = "buy:p1:0") => handleBotUpdate("b1", { callback_query: { id: "c", data, from: { id: 5 }, message: { chat: { id: 5, type: "private" } } } });
const textos = () => api.sendMessage.mock.calls.map((c) => c[1] as string);

beforeEach(() => {
  vi.clearAllMocks();
  passos.length = 0;
  api.sendMessage.mockImplementation(async (_c: number, t: string) => void passos.push(t.includes("PIX-") ? "pix na tela" : "msg"));
  api.answerCallbackQuery.mockResolvedValue(true);
  db.$executeRaw.mockResolvedValue(1);
  db.bot.findUnique.mockResolvedValue({ id: "b1", tokenEnc: "x", isActive: true });
  db.plan.findUnique.mockResolvedValue({ id: "p1", name: "VIP", priceCents: 1990, isActive: true, bot: { id: "b1", name: "B", tokenEnc: "x" } });
  db.order.findFirst.mockResolvedValue(null);
  db.order.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", createdAt: new Date(), ...data }));
  createPixCharge.mockResolvedValue({ id: "t1", identifier: "i", amountCents: 1990, copyPaste: "PIX-NOVO", qrImageUrl: null, qrBase64: null, expiresAt: daqui(30), mock: false });
});

describe("clique em comprar", () => {
  it("avisa na hora e mostra o PIX antes de evento, conversão e recuperação", async () => {
    await clicar();
    expect(textos()[0]).toBe("⏳ Gerando seu acesso, amor… só um instante 💕");
    expect(createPixCharge).toHaveBeenCalledTimes(1);
    const pix = passos.indexOf("pix na tela");
    expect(pix).toBeGreaterThan(0);
    for (const p of ["cadencia", "pix_gerado", "capi"]) expect(passos.indexOf(p)).toBeGreaterThan(pix);
    expect(db.trava.deleteMany).toHaveBeenCalledWith({ where: { id: "pix:b1:5" } });
  });

  it("clique repetido reenvia o PIX pendente, sem cobrança, pedido nem evento novos", async () => {
    db.order.findFirst.mockResolvedValue(pedido());
    await clicar();
    expect(createPixCharge).not.toHaveBeenCalled();
    expect(db.order.create).not.toHaveBeenCalled();
    expect(textos().join()).toContain("PIX-ANTIGO");
    expect(textos().at(-1)).toBe("<pre>PIX-ANTIGO</pre>\n\nVence em 25 min");
    expect(api.sendPhoto.mock.calls[0][1]).toBe("https://qr/1");
    expect(passos).not.toContain("pix_gerado");
    expect(passos).not.toContain("cadencia");
    expect(db.order.findFirst.mock.calls[0][0].where).toMatchObject({ botId: "b1", telegramUserId: "5", planId: "p1", amountCents: 1990, type: "principal", status: "pending" });
  });

  it("o código aparece uma vez só, por último, com o botão que copia direto", async () => {
    await clicar();
    expect(textos().filter((t) => t.includes("PIX-NOVO"))).toHaveLength(1);
    const [, texto, opts] = api.sendMessage.mock.calls.at(-1)!;
    expect(texto).toContain("<pre>PIX-NOVO</pre>");
    expect(opts.reply_markup.inline_keyboard.flat()).toEqual([
      { text: "Copiar", copy_text: { text: "PIX-NOVO" } },
      { text: "Já paguei", callback_data: "verify:novo" },
    ]);
  });

  it("só reaproveita com o mesmo valor: com desconto procura o preço menor", async () => {
    await clicar("buy:p1:20");
    expect(db.order.findFirst.mock.calls[0][0].where).toMatchObject({ amountCents: 1592, type: "downsell" });
  });

  it("dois cliques ao mesmo tempo: o segundo só avisa", async () => {
    db.$executeRaw.mockResolvedValue(0);
    await clicar();
    expect(textos()).toEqual(["seu Pix já está sendo gerado 💕"]);
    expect(createPixCharge).not.toHaveBeenCalled();
    expect(db.trava.deleteMany).not.toHaveBeenCalled();
  });

  it("order bump também passa pela trava e pelo reaproveitamento", async () => {
    db.order.findFirst.mockResolvedValue(pedido());
    await clicar("bump_no:p1");
    expect(textos()[0]).toContain("Gerando seu acesso");
    expect(createPixCharge).not.toHaveBeenCalled();
  });

  it("gateway fora: avisa o lead e solta a trava", async () => {
    createPixCharge.mockRejectedValue(new Error("AmploPay: fora"));
    await clicar();
    expect(textos().at(-1)).toContain("Não consegui gerar o PIX agora");
    expect(db.trava.deleteMany).toHaveBeenCalled();
  });

  it("bloqueou o bot no meio: o erro chega ao webhook e nada é agendado", async () => {
    api.sendMessage.mockResolvedValueOnce({}).mockRejectedValue(Object.assign(new Error("blocked"), { error_code: 403 }));
    await expect(clicar()).rejects.toMatchObject({ error_code: 403 });
    expect(passos).toContain("pix_gerado");
    expect(passos).not.toContain("cadencia");
  });
});

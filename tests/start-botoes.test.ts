import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn(), sendVideo: vi.fn(), sendPhoto: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));

vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));

const { botoesDoStart, EFEITOS, problemaDoBotao } = await import("@/lib/botoes");
const { alternarTag } = await import("@/components/emoji-textarea");
const { enviarEtapaPorBotao, montarTeclado } = await import("@/lib/flow-steps");
const { sendWelcome } = await import("@/lib/funnel");
const { PATCH } = await import("@/app/api/bots/[id]/route");

const bot = (o: Record<string, unknown> = {}) => ({
  id: "b1", tokenEnc: "x", startMessage: "<b>Oi</b>", startMediaId: null, startSpoiler: false, startProtegerConteudo: false,
  startApagarAposSegundos: null, ctaEnabled: true, ctaText: "Quero", ctaUrl: null, startBotoesJson: null, startEfeito: null, ...o,
});
const etapa = (id: string, o: Record<string, unknown> = {}) => ({
  id, botId: "b1", gatilho: "apos_start", atrasoMinutos: 10, texto: `texto ${id}`, midiaId: null, botoesJson: "[]", planIdsJson: "[]",
  ordem: 0, ativo: true, publicado: true, excluirAoPublicar: false, audioUrl: null, ...o,
});
const job = (id: string, stepId: string, gatilho = "apos_start") => ({ id, payloadJson: JSON.stringify({ stepId, gatilho }) });
const teclas = (call: unknown[]) => (call[2] as { reply_markup?: { inline_keyboard: unknown[][] } }).reply_markup?.inline_keyboard.flat() ?? [];
let chat = 7000;

beforeEach(() => {
  vi.resetAllMocks();
  for (const m of Object.values(db)) if (typeof m === "object") for (const [k, f] of Object.entries(m) as [string, ReturnType<typeof vi.fn>][]) {
    if (k === "findMany") f.mockResolvedValue([]);
    if (k === "count") f.mockResolvedValue(0);
    if (k === "updateMany") f.mockResolvedValue({ count: 1 });
    if (k === "create") f.mockResolvedValue({ id: "novo" });
  }
  api.sendMessage.mockResolvedValue({ message_id: 1 });
  api.sendVideo.mockResolvedValue({ message_id: 2 });
  db.bot.findUnique.mockResolvedValue(bot());
  chat += 1;
});

describe("botões do /start", () => {
  it("bot que nunca editou continua com o botão único de antes", () => {
    expect(botoesDoStart(bot())).toEqual([{ tipo: "mostrar_planos", texto: "Quero" }]);
    expect(botoesDoStart(bot({ ctaUrl: "https://a.b" }))).toEqual([{ tipo: "url", texto: "Quero", url: "https://a.b" }]);
    expect(botoesDoStart(bot({ ctaEnabled: false }))).toEqual([]);
    expect(botoesDoStart(bot({ startBotoesJson: "[]" }))).toEqual([]);
  });

  it("manda cada botão com o seu texto, na ordem, e pula plano pausado", async () => {
    db.plan.findMany.mockResolvedValue([
      { id: "p1", name: "VIP", priceCents: 1990, isActive: true },
      { id: "p2", name: "Velho", priceCents: 990, isActive: false },
    ]);
    db.bot.findUnique.mockResolvedValue(bot({
      startBotoesJson: JSON.stringify([
        { tipo: "etapa", stepId: null, texto: "Ver mais 🔥" }, { tipo: "plano", planId: "p1", texto: "" },
        { tipo: "plano", planId: "p2", texto: "x" }, { tipo: "etapa", stepId: "s9" },
      ]),
    }));
    await sendWelcome("b1", chat);
    expect(teclas(api.sendMessage.mock.calls[0])).toEqual([
      { text: "Ver mais 🔥", callback_data: "step:next" },
      { text: expect.stringMatching(/^VIP — R\$\s19,90$/), callback_data: "buy:p1:0" },
      { text: "Continuar", callback_data: "step:s9" },
    ]);
  });

  it("sem botão que sirva, não manda teclado vazio", async () => {
    expect(await montarTeclado("b1", [])).toBeUndefined();
  });

  it("painel: grava os botões e recusa etapa de outro bot", async () => {
    const patch = (b: unknown) => PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(b) }), { params: Promise.resolve({ id: "b1" }) });
    db.bot.update.mockResolvedValue(bot());
    const startBotoes = [{ tipo: "etapa", stepId: "s1", texto: "Ir" }];
    expect((await patch({ startBotoes })).status).toBe(400);
    expect(db.bot.update).not.toHaveBeenCalled();
    db.flowStep.findMany.mockResolvedValue([{ id: "s1" }]);
    expect((await patch({ startBotoes, startEfeito: "fogo" })).status).toBe(200);
    expect(db.bot.update.mock.calls[0][0].data).toEqual({ startBotoesJson: JSON.stringify(startBotoes), startEfeito: "fogo" });
    expect((await patch({ startEfeito: "inventado" })).status).toBe(400);
  });

  it("link sem endereço é barrado antes de salvar", () => {
    expect(problemaDoBotao({ tipo: "url", texto: "Site", url: "site.com" })).toMatch(/https/);
    expect(problemaDoBotao({ tipo: "etapa" })).toBeNull();
  });
});

describe("efeito da mensagem", () => {
  it("vai junto do texto", async () => {
    db.bot.findUnique.mockResolvedValue(bot({ startEfeito: "fogo" }));
    await sendWelcome("b1", chat);
    expect(api.sendMessage.mock.calls[0][2].message_effect_id).toBe(EFEITOS.fogo.telegramId);
  });
  it("recusado pelo Telegram: manda de novo sem ele", async () => {
    db.bot.findUnique.mockResolvedValue(bot({ startEfeito: "fogo" }));
    api.sendMessage.mockRejectedValueOnce(new Error("Bad Request: EFFECT_ID_INVALID"));
    await sendWelcome("b1", chat);
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage.mock.calls[1][2].message_effect_id).toBeUndefined();
  });
  it("com vídeo, o efeito e o spoiler vão na mídia", async () => {
    db.bot.findUnique.mockResolvedValue(bot({ startEfeito: "festa", startMediaId: "m1", startSpoiler: true }));
    db.media.findMany.mockResolvedValue([{ id: "m1", botId: "b1", status: "ready", telegramFileId: "f", tipo: "video", nomeArquivo: "a.mp4" }]);
    await sendWelcome("b1", chat);
    expect(api.sendVideo.mock.calls[0][2]).toMatchObject({ has_spoiler: true, message_effect_id: EFEITOS.festa.telegramId });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});

describe("botão de etapa", () => {
  const etapas = (...l: ReturnType<typeof etapa>[]) =>
    db.flowStep.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => l.find((s) => s.id === where.id) ?? null);

  it("próxima: manda a primeira pendente publicada e tira só ela da fila", async () => {
    etapas(etapa("s1", { publicado: false }), etapa("s2"), etapa("s3"));
    db.followUp.findMany.mockResolvedValue([job("f0", "sX", "vencendo"), job("f1", "s1"), job("f2", "s2"), job("f3", "s3")]);
    expect(await enviarEtapaPorBotao("b1", chat, null)).toBe("enviada");
    expect(api.sendMessage.mock.calls[0][1]).toBe("texto s2");
    expect(db.followUp.updateMany.mock.calls.map((c) => c[0].where.id)).toEqual(["f2"]);
  });
  it("etapa escolhida sai mesmo fora da fila e fica registrada", async () => {
    etapas(etapa("s5"));
    expect(await enviarEtapaPorBotao("b1", chat, "s5")).toBe("enviada");
    expect(db.followUp.create.mock.calls[0][0].data).toMatchObject({ status: "sent", telegramUserId: String(chat) });
  });
  it("toque duplo não manda de novo; sem etapa devolve nada", async () => {
    expect(await enviarEtapaPorBotao("b1", chat, null)).toBe("nada");
    db.followUp.count.mockResolvedValue(1);
    expect(await enviarEtapaPorBotao("b1", chat, null)).toBe("repetida");
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
  it("falha no envio devolve a etapa para a fila", async () => {
    etapas(etapa("s2"));
    db.followUp.findMany.mockResolvedValue([job("f2", "s2")]);
    api.sendMessage.mockRejectedValue(new Error("rede"));
    expect(await enviarEtapaPorBotao("b1", chat, null)).toBe("nada");
    expect(db.followUp.update.mock.calls[0][0]).toMatchObject({ where: { id: "f2" }, data: { status: "pending" } });
  });
  it("etapa de outro bot não é enviada", async () => {
    etapas(etapa("s7", { botId: "b2" }));
    expect(await enviarEtapaPorBotao("b1", chat, "s7")).toBe("nada");
  });
});

it("formatação: envolve a seleção e tira se já estiver", () => {
  expect(alternarTag("oi amor", 3, 7, "b")).toEqual({ inicio: 3, fim: 7, novo: "<b>amor</b>" });
  expect(alternarTag("oi <b>amor</b>", 6, 10, "b")).toEqual({ inicio: 3, fim: 14, novo: "amor" });
});

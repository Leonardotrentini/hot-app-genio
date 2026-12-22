import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
const api = { deleteMessage: vi.fn() };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api }) }));
const { deleteChannelPosts } = await import("@/lib/channel-posts");
const { placeHiddenLink, hiddenBotLinkHtml } = await import("@/lib/tg-html");

const post = (o: Record<string, unknown>) => ({
  id: "p", status: "sent", telegramMessageIdsJson: "[]", bot: { tokenEnc: "x" }, channel: { chatId: "-100" }, ...o,
});

describe("link camuflado", () => {
  const html = hiddenBotLinkHtml("thayna_previas_bot", "Quer ver completinho?");
  it("sem seleção vai no final, numa linha própria (mesmo com o cursor no começo)", () => {
    const r = placeHiddenLink("Se você soubesse...\nNo vip tem 😘  \n", html);
    expect(r.message).toBe(`Se você soubesse...\nNo vip tem 😘\n\n${html}`);
  });
  it("texto vazio: só o link", () => {
    expect(placeHiddenLink("", html).message).toBe(html);
  });
  it("com seleção, o trecho vira o link no lugar", () => {
    const r = placeHiddenLink("oi VEM AQUI tchau", html, { start: 3, end: 11 });
    expect(r.message).toBe(`oi ${html} tchau`);
  });
});

describe("apagar envios do canal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("enviado com id: apaga no canal e do histórico", async () => {
    db.channelPost.findMany.mockResolvedValue([post({ telegramMessageIdsJson: "[11,12]" })]);
    api.deleteMessage.mockResolvedValue(true);
    const [r] = await deleteChannelPosts(["p"]);
    expect(api.deleteMessage.mock.calls).toEqual([["-100", 11], ["-100", 12]]);
    expect(db.channelPost.delete).toHaveBeenCalledWith({ where: { id: "p" } });
    expect(r).toMatchObject({ removido: true, apagadoNoCanal: true });
  });

  it("Telegram recusa (mais de 48 h): continua no histórico, com o aviso", async () => {
    db.channelPost.findMany.mockResolvedValue([post({ telegramMessageIdsJson: "[11]" })]);
    api.deleteMessage.mockRejectedValue(new Error("Bad Request: message can't be deleted"));
    const [r] = await deleteChannelPosts(["p"]);
    expect(r).toMatchObject({ removido: false, apagadoNoCanal: false });
    expect(r.aviso).toMatch(/48 h/);
    expect(db.channelPost.delete).not.toHaveBeenCalled();
  });

  it("já apagado à mão no canal: sai do histórico", async () => {
    db.channelPost.findMany.mockResolvedValue([post({ telegramMessageIdsJson: "[11]" })]);
    api.deleteMessage.mockRejectedValue(new Error("Bad Request: message to delete not found"));
    expect((await deleteChannelPosts(["p"]))[0]).toMatchObject({ removido: true });
  });

  it("enviado antigo sem id: continua no histórico; com soHistorico, sai sem mexer no canal", async () => {
    db.channelPost.findMany.mockResolvedValue([post({})]);
    expect((await deleteChannelPosts(["p"]))[0]).toMatchObject({ removido: false, apagadoNoCanal: false });
    expect(db.channelPost.delete).not.toHaveBeenCalled();
    expect((await deleteChannelPosts(["p"], { soHistorico: true }))[0]).toMatchObject({ removido: true, apagadoNoCanal: null });
    expect(api.deleteMessage).not.toHaveBeenCalled();
  });

  it("agendado: some e não sai mais; em envio: não mexe", async () => {
    db.channelPost.findMany.mockResolvedValue([post({ id: "a", status: "scheduled" }), post({ id: "b", status: "processing" })]);
    const r = await deleteChannelPosts(["a", "b"]);
    expect(r[0]).toMatchObject({ removido: true, apagadoNoCanal: null });
    expect(r[1]).toMatchObject({ removido: false });
    expect(db.channelPost.delete).toHaveBeenCalledTimes(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { editarPostEnviado, lerLinkDoPost, motivoNaoEdita, motivoNaoTroca, precisaDoLink, vincularPostPeloLink } = await import("@/lib/editar-enviado");

const post = (o: Record<string, unknown> = {}) => ({
  id: "p1", status: "sent", botId: "b1", message: 'oi <a href="https://t.me/x_bot?start=previas">vem</a>', mediaType: "video",
  mediaUrl: "https://s/v.mp4", mediaIdsJson: "[]", telegramMessageIdsJson: "[55]", botoesJson: '[{"texto":"VIP","url":"https://t.me/x_bot"}]',
  bot: { tokenEnc: "x", username: "x_bot", vaultChatId: "-100200" }, channel: { chatId: "-100300", title: "Prévias" }, ...o,
});
const api = {
  forwardMessage: vi.fn(),
  deleteMessage: vi.fn(),
  editMessageMedia: vi.fn(),
  editMessageCaption: vi.fn(),
  editMessageText: vi.fn(),
};
const trocar = (texto?: string) => editarPostEnviado({ postId: "p1", midiaId: "m2", texto }, api as never);
const editar = (texto: string) => editarPostEnviado({ postId: "p1", texto }, api as never);

beforeEach(() => {
  vi.clearAllMocks();
  db.channelPost.findUnique.mockResolvedValue(post());
  db.media.findMany.mockResolvedValue([{ id: "m2", botId: "b1", status: "ready", telegramFileId: "FOTO", tipo: "photo", nomeArquivo: "a.png" }]);
  db.media.findFirst.mockResolvedValue(null);
  db.media.count.mockResolvedValue(0);
  db.media.create.mockResolvedValue({ id: "velha" });
  db.auditLog.create.mockResolvedValue({});
  api.forwardMessage.mockResolvedValue({ message_id: 9, chat: { id: -100200 }, video: { file_id: "VELHO", file_unique_id: "u" } });
  api.deleteMessage.mockResolvedValue(true);
  api.editMessageMedia.mockResolvedValue(true);
  api.editMessageCaption.mockResolvedValue(true);
  api.editMessageText.mockResolvedValue(true);
});

describe("trocar a mídia de um post enviado", () => {
  it("guarda o vídeo antigo e troca no mesmo post, com texto, código do link e botões", async () => {
    const r = await trocar();
    expect(api.forwardMessage).toHaveBeenCalledWith("-100200", "-100300", 55, { disable_notification: true });
    const [chat, msg, media, extra] = api.editMessageMedia.mock.calls[0];
    expect([chat, msg, media.type, media.media]).toEqual(["-100300", 55, "photo", "FOTO"]);
    expect(media.caption).toContain("?start=p_p1");
    expect(extra.reply_markup.inline_keyboard[0][0].text).toBe("VIP");
    expect(db.media.create.mock.calls[0][0].data).toMatchObject({ botId: "b1", pasta: "trocadas", telegramFileId: "VELHO", tipo: "video", status: "ready" });
    expect(db.channelPost.update.mock.calls[0][0].data).toMatchObject({ mediaIdsJson: '["m2"]', mediaType: "photo", mediaUrl: null });
    expect(api.deleteMessage).not.toHaveBeenCalled();
    expect(r.antiga).toMatch(/trocadas/);
  });

  it("mídia antiga já na Biblioteca: não faz cópia", async () => {
    db.channelPost.findUnique.mockResolvedValue(post({ mediaIdsJson: '["m1"]' }));
    db.media.count.mockResolvedValue(1);
    await trocar();
    expect(api.forwardMessage).not.toHaveBeenCalled();
    expect(api.editMessageMedia).toHaveBeenCalledOnce();
  });

  it("não conseguiu guardar a antiga: não troca nada", async () => {
    api.forwardMessage.mockRejectedValue(new Error("message to forward not found"));
    await expect(trocar()).rejects.toThrow(/não existe mais.*Nada foi trocado/);
    db.channelPost.findUnique.mockResolvedValue(post({ bot: { tokenEnc: "x", username: "x_bot", vaultChatId: null } }));
    await expect(trocar()).rejects.toThrow(/cofre/);
    expect(api.editMessageMedia).not.toHaveBeenCalled();
    expect(db.channelPost.update).not.toHaveBeenCalled();
  });

  it("Telegram recusou a edição: apaga a cópia do cofre e o painel não muda", async () => {
    api.editMessageMedia.mockRejectedValue(new Error("message can't be edited"));
    await expect(trocar()).rejects.toThrow(/não deixa editar/);
    expect(api.deleteMessage).toHaveBeenCalledWith("-100200", 9);
    expect(db.channelPost.update).not.toHaveBeenCalled();
    expect(db.media.create).not.toHaveBeenCalled();
  });

  it("texto longo saiu em outra mensagem: a mídia nova vai sem legenda e sem botões", async () => {
    db.channelPost.findUnique.mockResolvedValue(post({ telegramMessageIdsJson: "[55,56]" }));
    await trocar();
    const [, msg, media, extra] = api.editMessageMedia.mock.calls[0];
    expect([msg, media.caption, extra]).toEqual([55, undefined, {}]);
  });

  it("mídia de outro bot, álbum, sem mídia, agendado e sem id: recusa", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m2", botId: "b9", status: "ready", telegramFileId: "F", tipo: "photo" }]);
    await expect(trocar()).rejects.toThrow(/outro bot/);
    expect(api.forwardMessage).not.toHaveBeenCalled();
    expect(motivoNaoTroca(post({ mediaType: "album" }))).toMatch(/álbum/);
    expect(motivoNaoTroca(post({ mediaType: "none" }))).toMatch(/não tem mídia/);
    expect(motivoNaoTroca(post({ status: "scheduled" }))).toMatch(/enviado/);
    expect(motivoNaoTroca(post({ telegramMessageIdsJson: "[]" }))).toMatch(/à mão/);
    expect(motivoNaoTroca(post())).toBeNull();
  });
});

describe("mudar a legenda de um post enviado", () => {
  const novo = 'foto nova <a href="https://t.me/x_bot?start=previas">entra</a>';

  it("só a legenda: mantém os botões, põe o código no link e grava o texto sem mexer na mídia", async () => {
    const r = await editar(novo);
    const [chat, msg, o] = api.editMessageCaption.mock.calls[0];
    expect([chat, msg]).toEqual(["-100300", 55]);
    expect(o.caption).toBe('foto nova <a href="https://t.me/x_bot?start=p_p1">entra</a>');
    expect(o.reply_markup.inline_keyboard[0][0].text).toBe("VIP");
    expect(db.channelPost.update.mock.calls[0][0].data).toEqual({ message: novo });
    expect(api.editMessageMedia).not.toHaveBeenCalled();
    expect(api.forwardMessage).not.toHaveBeenCalled();
    expect(r).toMatchObject({ legendaTrocada: true });
  });

  it("legenda e mídia juntas vão numa edição só", async () => {
    await trocar(novo);
    expect(api.editMessageMedia.mock.calls[0][2].caption).toContain("foto nova");
    expect(api.editMessageCaption).not.toHaveBeenCalled();
    expect(db.channelPost.update.mock.calls[0][0].data).toMatchObject({ message: novo, mediaType: "photo" });
  });

  it("post só de texto e texto em mensagem separada: edita a mensagem certa", async () => {
    db.channelPost.findUnique.mockResolvedValue(post({ mediaType: "none", mediaUrl: null }));
    await editar("oi");
    expect(api.editMessageText.mock.calls[0].slice(0, 3)).toEqual(["-100300", 55, "oi"]);
    db.channelPost.findUnique.mockResolvedValue(post({ telegramMessageIdsJson: "[55,56]" }));
    await editar("oi");
    expect(api.editMessageText.mock.calls[1][1]).toBe(56);
    await expect(editar(" ")).rejects.toThrow(/vazio/);
  });

  it("álbum: a legenda fica na 1ª mídia e a mensagem dos botões não muda", async () => {
    db.channelPost.findUnique.mockResolvedValue(post({ mediaType: "album", mediaIdsJson: '["a","b"]', telegramMessageIdsJson: "[55,56,57]" }));
    await editar("oi");
    expect(api.editMessageCaption.mock.calls[0]).toEqual(["-100300", 55, { caption: "oi", parse_mode: "HTML" }]);
    await expect(editar("x".repeat(1025))).rejects.toThrow(/1024/);
  });

  it("texto em mensagem separada e a mídia falha: avisa que só o texto mudou", async () => {
    db.channelPost.findUnique.mockResolvedValue(post({ telegramMessageIdsJson: "[55,56]" }));
    api.editMessageMedia.mockRejectedValue(new Error("boom"));
    await expect(trocar("oi")).rejects.toThrow(/Só o texto/);
    expect(db.channelPost.update.mock.calls.map((c) => c[0].data)).toEqual([{ message: "oi" }]);
  });

  it("Telegram recusou: o painel não muda; texto igual ao do canal: grava", async () => {
    api.editMessageCaption.mockRejectedValue(new Error("can't parse entities"));
    await expect(editar("<a")).rejects.toThrow(/formatação quebrada/);
    expect(db.channelPost.update).not.toHaveBeenCalled();
    api.editMessageCaption.mockRejectedValue(new Error("message is not modified"));
    await editar("oi");
    expect(db.channelPost.update).toHaveBeenCalledOnce();
  });

  it("nada mudou, longo demais ou sem id: recusa antes de chamar o Telegram", async () => {
    await expect(editar(post().message)).rejects.toThrow(/Nada para mudar/);
    await expect(editar("x".repeat(1025))).rejects.toThrow(/1024/);
    expect(motivoNaoEdita(post({ telegramMessageIdsJson: "[]" }))).toMatch(/à mão/);
    expect(motivoNaoEdita(post({ mediaType: "album" }))).toBeNull();
    expect(api.editMessageCaption).not.toHaveBeenCalled();
  });
});

describe("post antigo, sem o id da mensagem: libera pelo link", () => {
  const sentAt = new Date("2026-12-11T15:00:22Z");
  const antigo = (o: Record<string, unknown> = {}) => post({ telegramMessageIdsJson: "[]", sentAt, channelId: "c1", ...o });
  const apiLink = { getChat: vi.fn(), forwardMessage: vi.fn(), deleteMessage: vi.fn() };
  const vincular = (link = "https://t.me/c/300/12") => vincularPostPeloLink({ postId: "p1", link }, apiLink as never);
  const copia = (date: number, o: Record<string, unknown> = { video: { file_id: "V" } }) => ({
    message_id: 9, forward_origin: { type: "channel", date }, ...o,
  });

  beforeEach(() => {
    db.channelPost.findUnique.mockResolvedValue(antigo());
    db.channelPost.findMany.mockResolvedValue([]);
    apiLink.getChat.mockResolvedValue({ username: "Previas_Canal" });
    apiLink.deleteMessage.mockResolvedValue(true);
    apiLink.forwardMessage.mockResolvedValue(copia(sentAt.getTime() / 1000 - 20));
  });

  it("lê link privado e público e recusa o resto", () => {
    expect(lerLinkDoPost(" https://t.me/c/300/12?single ")).toEqual({ canal: { interno: "300" }, msgId: 12 });
    expect(lerLinkDoPost("t.me/Previas_Canal/7")).toEqual({ canal: { username: "previas_canal" }, msgId: 7 });
    for (const l of ["https://t.me/+abc", "https://t.me/x_bot?start=1", "https://evil.com/c/300/12", "12"]) expect(lerLinkDoPost(l)).toBeNull();
  });

  it("confere canal, mídia e hora, apaga a cópia e guarda o id", async () => {
    expect(await vincular()).toMatchObject({ ok: true, podeTrocarMidia: true });
    expect(apiLink.forwardMessage).toHaveBeenCalledWith("-100200", "-100300", 12, { disable_notification: true });
    expect(apiLink.deleteMessage).toHaveBeenCalledWith("-100200", 9);
    expect(db.channelPost.update.mock.calls[0][0].data).toEqual({ telegramMessageIdsJson: "[12]" });
    await vincular("https://t.me/previas_canal/12");
    expect(db.channelPost.update).toHaveBeenCalledTimes(2);
  });

  it("link de outro canal, de outro post ou apagado: não guarda nada", async () => {
    await expect(vincular("https://t.me/c/999/12")).rejects.toThrow(/outro canal/);
    await expect(vincular("https://t.me/outro_canal/12")).rejects.toThrow(/outro canal/);
    expect(apiLink.forwardMessage).not.toHaveBeenCalled();
    apiLink.forwardMessage.mockResolvedValue(copia(sentAt.getTime() / 1000 - 3600));
    await expect(vincular()).rejects.toThrow(/outro post/);
    apiLink.forwardMessage.mockResolvedValue(copia(sentAt.getTime() / 1000, {}));
    await expect(vincular()).rejects.toThrow(/outro post/);
    apiLink.forwardMessage.mockRejectedValue(new Error("message to forward not found"));
    await expect(vincular()).rejects.toThrow(/não existe mais/);
    db.channelPost.findMany.mockResolvedValue([{ telegramMessageIdsJson: "[11,12]" }]);
    await expect(vincular()).rejects.toThrow(/outro post do histórico/);
    expect(db.channelPost.update).not.toHaveBeenCalled();
  });

  it("só vale para post enviado, sem id e que não é álbum", () => {
    expect(precisaDoLink(antigo())).toBe(true);
    expect(precisaDoLink(post())).toBe(false);
    expect(precisaDoLink(antigo({ mediaType: "album" }))).toBe(false);
    expect(precisaDoLink(antigo({ status: "scheduled" }))).toBe(false);
  });
});

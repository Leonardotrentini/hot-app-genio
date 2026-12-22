import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { trocarMidiaDoPost, motivoNaoTroca } = await import("@/lib/trocar-midia");

const post = (o: Record<string, unknown> = {}) => ({
  id: "p1", status: "sent", botId: "b1", message: 'oi <a href="https://t.me/x_bot?start=previas">vem</a>', mediaType: "video",
  mediaUrl: "https://s/v.mp4", mediaIdsJson: "[]", telegramMessageIdsJson: "[55]", botoesJson: '[{"texto":"VIP","url":"https://t.me/x_bot"}]',
  bot: { tokenEnc: "x", username: "x_bot", vaultChatId: "-100200" }, channel: { chatId: "-100300", title: "Prévias" }, ...o,
});
const api = {
  forwardMessage: vi.fn(),
  deleteMessage: vi.fn(),
  editMessageMedia: vi.fn(),
};
const trocar = () => trocarMidiaDoPost({ postId: "p1", midiaId: "m2" }, api as never);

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
    expect(db.channelPost.update.mock.calls[0][0].data).toEqual({ mediaIdsJson: '["m2"]', mediaType: "photo", mediaUrl: null });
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

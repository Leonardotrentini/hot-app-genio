import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const api = {
  sendPhoto: vi.fn().mockResolvedValue({ message_id: 1 }),
  sendVideo: vi.fn().mockResolvedValue({ message_id: 2 }),
  sendDocument: vi.fn().mockResolvedValue({ message_id: 3 }),
  sendMessage: vi.fn().mockResolvedValue({ message_id: 4 }),
  sendMediaGroup: vi.fn().mockResolvedValue([{ message_id: 5 }, { message_id: 6 }]),
};
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api }) }));

const { publishChannelPost, reschedulePost } = await import("@/lib/channel-posts");
const { botoesSchema, tecladoDoPost, botoesEfetivos } = await import("@/lib/channel-buttons");
const { scheduleFolderBatch } = await import("@/lib/media/batch");
const channelPostsRoute = await import("@/app/api/channel-posts/route");

const VIP = [{ texto: "🔥 Ver sem censura no VIP", url: "https://t.me/tamires_vip_bot" }];
const PADRAO = [{ texto: "Entrar no VIP", url: "https://t.me/canal_padrao_bot?start=previa" }];

const post = (o: Record<string, unknown> = {}, canal: Record<string, unknown> = {}) => ({
  id: "p1", botId: "b1", channelId: "c1", message: "oi", mediaUrl: null, mediaType: "none", mediaIdsJson: "[]",
  botoesJson: null, status: "processing",
  bot: { tokenEnc: "x", username: "bot_do_canal" },
  channel: { botId: "b1", chatId: "-100canal", botoesPadraoJson: "[]", textoBotoesAlbum: "👇", ...canal },
  ...o,
});

function preparar(p: ReturnType<typeof post>) {
  db.channelPost.updateMany.mockResolvedValue({ count: 1 });
  db.channelPost.findUnique.mockResolvedValue(p);
  db.channelPost.update.mockImplementation(async ({ data }: { data: object }) => ({ ...p, ...data }));
}

const teclado = (b: { texto: string; url: string }[]) => ({ inline_keyboard: b.map((x) => [{ text: x.texto, url: x.url }]) });

describe("botões nos posts de canal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("texto com botão próprio", async () => {
    preparar(post({ botoesJson: JSON.stringify(VIP) }));
    await publishChannelPost("p1");
    expect(api.sendMessage.mock.calls[0][2].reply_markup).toEqual(teclado(VIP));
  });

  it("foto e vídeo por link com botão", async () => {
    preparar(post({ mediaType: "photo", mediaUrl: "https://x.com/a.jpg", botoesJson: JSON.stringify(VIP) }));
    await publishChannelPost("p1");
    expect(api.sendPhoto.mock.calls[0][2]).toMatchObject({ caption: "oi", reply_markup: teclado(VIP) });

    preparar(post({ mediaType: "video", mediaUrl: "https://x.com/a.mp4", botoesJson: JSON.stringify(VIP) }));
    await publishChannelPost("p1");
    expect(api.sendVideo.mock.calls[0][2].reply_markup).toEqual(teclado(VIP));
  });

  it("mídia da Biblioteca com botão (na própria mídia)", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m1", botId: "b1", status: "ready", telegramFileId: "F", tipo: "video", nomeArquivo: "v" }]);
    preparar(post({ mediaType: "library", mediaIdsJson: '["m1"]', botoesJson: JSON.stringify(VIP) }));
    await publishChannelPost("p1");
    expect(api.sendVideo.mock.calls[0][2].reply_markup).toEqual(teclado(VIP));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("álbum com botões: álbum e logo depois a mensagem com os botões (texto do canal)", async () => {
    db.media.findMany.mockResolvedValue([
      { id: "m1", botId: "b1", status: "ready", telegramFileId: "A", tipo: "photo", nomeArquivo: "a" },
      { id: "m2", botId: "b1", status: "ready", telegramFileId: "B", tipo: "photo", nomeArquivo: "b" },
    ]);
    preparar(post({ mediaType: "album", mediaIdsJson: '["m1","m2"]', botoesJson: JSON.stringify(VIP) }, { textoBotoesAlbum: "Toca aqui 👇" }));
    await publishChannelPost("p1");
    expect(api.sendMediaGroup).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith("-100canal", "Toca aqui 👇", { parse_mode: "HTML", reply_markup: teclado(VIP) });
    const ids = JSON.parse(db.channelPost.update.mock.calls.at(-1)![0].data.telegramMessageIdsJson);
    expect(ids).toEqual([5, 6, 4]);
  });

  it("post sem botões próprios usa os botões padrão do canal (com o código do post no ?start=)", async () => {
    preparar(post({ botoesJson: null }, { botoesPadraoJson: JSON.stringify(PADRAO) }));
    await publishChannelPost("p1");
    const kb = api.sendMessage.mock.calls[0][2].reply_markup;
    expect(kb.inline_keyboard[0][0].text).toBe("Entrar no VIP");
    expect(kb.inline_keyboard[0][0].url).toMatch(/^https:\/\/t\.me\/canal_padrao_bot\?start=p_/);
  });

  it('"[]" tira os botões mesmo com padrão no canal', async () => {
    preparar(post({ botoesJson: "[]" }, { botoesPadraoJson: JSON.stringify(PADRAO) }));
    await publishChannelPost("p1");
    expect(api.sendMessage.mock.calls[0][2]).not.toHaveProperty("reply_markup");
  });

  it("post antigo (sem botões, canal sem padrão) sai igual", async () => {
    preparar(post({ mediaType: "photo", mediaUrl: "https://x.com/a.jpg" }));
    await publishChannelPost("p1");
    expect(api.sendPhoto.mock.calls[0][2]).toEqual({ caption: "oi", parse_mode: "HTML" });
  });
});

describe("gravação dos botões", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lote de pasta grava os botões em todos os posts; sem botões fica null (padrão do canal)", async () => {
    db.channel.findUnique.mockResolvedValue({ id: "c1", botId: "b1", title: "VIP", chatId: "-100" });
    db.media.findMany.mockResolvedValue([
      { id: "m1", nomeArquivo: "1", status: "ready", ordem: 1 },
      { id: "m2", nomeArquivo: "2", status: "ready", ordem: 2 },
    ]);
    const base = { channelId: "c1", botId: "b1", pasta: "p", inicio: "2027-01-01T00:00:00-03:00", postsPorDia: 2, horarios: ["09:00", "21:00"], dryRun: false };
    await scheduleFolderBatch({ ...base, botoes: VIP });
    const data = db.channelPost.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(2);
    expect(data.every((d: { botoesJson: string }) => d.botoesJson === JSON.stringify(VIP))).toBe(true);
    await scheduleFolderBatch(base);
    expect(db.channelPost.createMany.mock.calls[1][0].data[0].botoesJson).toBeNull();
  });

  it("reprogramar copia os botões do original e aceita trocar", async () => {
    db.channelPost.findUnique.mockResolvedValue({
      id: "p1", status: "sent", botId: "b1", channelId: "c1", message: "oi", mediaType: "none", mediaUrl: null, mediaIdsJson: "[]",
      telegramMessageIdsJson: "[1]", botoesJson: JSON.stringify(VIP), bot: { tokenEnc: "x", vaultChatId: null }, channel: { chatId: "-1", title: "VIP" },
    });
    db.channelPost.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", ...data }));
    const quando = new Date(Date.now() + 86_400_000);
    await reschedulePost({ postId: "p1", quando });
    expect(db.channelPost.create.mock.calls[0][0].data.botoesJson).toBe(JSON.stringify(VIP));
    await reschedulePost({ postId: "p1", quando, botoes: null });
    expect(db.channelPost.create.mock.calls[1][0].data.botoesJson).toBeNull();
  });

  it("editar post agendado: null volta ao padrão e [] tira os botões", async () => {
    db.channelPost.findFirst.mockResolvedValue({ status: "scheduled", mediaType: "none", mediaUrl: null, mediaIdsJson: "[]", botId: "b1", channelId: "c1", scheduledAt: null });
    db.channelPost.updateMany.mockResolvedValue({ count: 1 });
    const patch = (body: object) =>
      channelPostsRoute.PATCH(new Request("http://x/api/channel-posts", { method: "PATCH", body: JSON.stringify({ id: "p1", ...body }) }));
    expect((await patch({ botoes: VIP })).status).toBe(200);
    expect(db.channelPost.updateMany.mock.calls[0][0].data).toEqual({ botoesJson: JSON.stringify(VIP) });
    await patch({ botoes: null });
    expect(db.channelPost.updateMany.mock.calls[1][0].data).toEqual({ botoesJson: null });
    await patch({ botoes: [] });
    expect(db.channelPost.updateMany.mock.calls[2][0].data).toEqual({ botoesJson: "[]" });
    const ruim = await patch({ botoes: [{ texto: "x", url: "http://inseguro.com" }] });
    expect(ruim.status).toBe(400);
    expect((await ruim.json()).error).toMatch(/Botões/);
  });
});

describe("validação", () => {
  it("até 8 botões, texto até 64, só https:// ou tg://", () => {
    expect(botoesSchema.safeParse(VIP).success).toBe(true);
    expect(botoesSchema.safeParse(Array(9).fill(VIP[0])).success).toBe(false);
    expect(botoesSchema.safeParse([{ texto: "x".repeat(65), url: "https://a.com" }]).success).toBe(false);
    expect(botoesSchema.safeParse([{ texto: "x", url: "javascript:alert(1)" }]).success).toBe(false);
    expect(botoesSchema.safeParse([{ texto: "x", url: "tg://resolve?domain=a" }]).success).toBe(true);
  });

  it("um botão por linha; sem botões não manda teclado", () => {
    expect(tecladoDoPost([], "p")).toBeUndefined();
    expect(tecladoDoPost([...VIP, ...VIP], "p")!.inline_keyboard).toHaveLength(2);
    expect(botoesEfetivos({ botoesJson: null }, { botoesPadraoJson: "lixo" })).toEqual([]);
  });
});

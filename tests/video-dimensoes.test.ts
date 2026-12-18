import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => `tok-${v}`, encrypt: (v: string) => v }));
const { mp4Info, videoInfo } = await import("@/lib/media/mp4-info");
const { uploadToVault } = await import("@/lib/media/library");
const { capturarPostDoCofre, pastaDaLegenda } = await import("@/lib/media/cofre-captura");

const fixture = (n: string) => path.join(__dirname, "fixtures", n);
const bytes = (n: string) => new Uint8Array(readFileSync(fixture(n)));

beforeEach(() => vi.resetAllMocks());

describe("dimensões do vídeo lidas do MP4", () => {
  it("vertical 1080x1920, com o índice no fim ou no começo do arquivo", () => {
    expect(mp4Info(bytes("vertical.mp4"))).toEqual({ width: 1080, height: 1920, duration: 3 });
    expect(mp4Info(bytes("faststart.mp4"))).toEqual({ width: 1080, height: 1920, duration: 3 });
  });

  it("rotação de 90° (celular) troca largura e altura", () => {
    expect(mp4Info(bytes("rotacionado.mp4"))).toMatchObject({ width: 1920, height: 1080 });
  });

  it("lê de um caminho de arquivo (worker) e devolve null para o que não é MP4", async () => {
    expect(await videoInfo(fixture("vertical.mp4"))).toMatchObject({ width: 1080, height: 1920 });
    expect(mp4Info(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(await videoInfo("/nao/existe.mp4")).toBeNull();
  });
});

describe("upload de vídeo para o cofre", () => {
  it("manda width, height e duration no sendVideo", async () => {
    const sendVideo = vi.fn(async () => ({ video: { file_id: "F1", duration: 3 } }));
    const tg = { api: { sendVideo } } as never;
    const up = await uploadToVault(tg, "-100", "video", bytes("vertical.mp4"), "v.mp4");
    expect(up.fileId).toBe("F1");
    expect(sendVideo).toHaveBeenCalledWith("-100", expect.anything(), expect.objectContaining({ width: 1080, height: 1920, duration: 3, supports_streaming: true }));
  });

  it("dimensões informadas pelo chamador têm prioridade", async () => {
    const sendVideo = vi.fn(async () => ({ video: { file_id: "F2" } }));
    await uploadToVault({ api: { sendVideo } } as never, "-100", "video", bytes("vertical.mp4"), "v.mp4", { width: 720, height: 1280, duration: 9 });
    expect(sendVideo).toHaveBeenCalledWith("-100", expect.anything(), expect.objectContaining({ width: 720, height: 1280, duration: 9 }));
  });
});

describe("mídia postada à mão no cofre entra na Biblioteca", () => {
  const bot = { id: "B1", vaultChatId: "-100777" };

  it("vídeo com #pasta na legenda vira mídia pronta nessa pasta", async () => {
    db.media.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ ordem: 4 });
    db.media.create.mockImplementation(async (a: { data: unknown }) => a.data);
    const m = await capturarPostDoCofre(bot, {
      message_id: 55,
      chat: { id: -100777 },
      caption: "novo #VIP 🔥",
      video: { file_id: "VID", file_size: 1000, duration: 12, width: 1080, height: 1920, file_name: "2.mp4", mime_type: "video/mp4" },
    });
    expect(m).toMatchObject({ botId: "B1", pasta: "vip", tipo: "video", telegramFileId: "VID", status: "ready", source: "cofre", sourceRef: "-100777:55", ordem: 5, duracaoSeg: 12, nomeArquivo: "2.mp4" });
  });

  it("foto sem hashtag vai para a pasta cofre, maior resolução", async () => {
    db.media.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    db.media.create.mockImplementation(async (a: { data: unknown }) => a.data);
    const m = await capturarPostDoCofre(bot, {
      message_id: 9,
      chat: { id: -100777 },
      photo: [{ file_id: "P-small" }, { file_id: "P-big", file_size: 500 }],
    });
    expect(m).toMatchObject({ pasta: "cofre", tipo: "photo", telegramFileId: "P-big", ordem: 1, nomeArquivo: "cofre-9.jpg" });
  });

  it("ignora outro chat, texto puro e o que já está na Biblioteca", async () => {
    expect(await capturarPostDoCofre(bot, { message_id: 1, chat: { id: -1 }, video: { file_id: "X" } })).toBeNull();
    expect(await capturarPostDoCofre(bot, { message_id: 2, chat: { id: -100777 } })).toBeNull();
    db.media.findFirst.mockResolvedValueOnce({ id: "JA" });
    expect(await capturarPostDoCofre(bot, { message_id: 3, chat: { id: -100777 }, video: { file_id: "F1" } })).toBeNull();
    expect(db.media.create).not.toHaveBeenCalled();
  });

  it("pasta da legenda", () => {
    expect(pastaDaLegenda("#previas/canal oi")).toBe("previas/canal");
    expect(pastaDaLegenda("#videos-corrigidos")).toBe("videos-corrigidos");
    expect(pastaDaLegenda("sem tag")).toBe("cofre");
    expect(pastaDaLegenda(undefined)).toBe("cofre");
  });
});

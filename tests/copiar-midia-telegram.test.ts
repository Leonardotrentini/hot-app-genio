import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => `tok-${v}`, encrypt: (v: string) => v }));
const { downloadDoTelegram } = await import("@/lib/media/library");

beforeEach(() => vi.resetAllMocks());

describe("cópia de mídia entre bots pelo Telegram", () => {
  it("o bot de origem baixa o arquivo do próprio cofre", async () => {
    db.media.findUnique.mockResolvedValue({ id: "M1", telegramFileId: "FID", bot: { tokenEnc: "origem" } });
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: string) => {
        urls.push(u);
        return u.includes("/getFile")
          ? new Response(JSON.stringify({ ok: true, result: { file_path: "videos/a.mp4", file_size: 5 } }))
          : new Response(new Uint8Array([1, 2, 3]));
      }),
    );
    const res = await downloadDoTelegram("M1");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(urls).toEqual([
      "https://api.telegram.org/bottok-origem/getFile?file_id=FID",
      "https://api.telegram.org/file/bottok-origem/videos/a.mp4",
    ]);
  });

  it("arquivo grande demais ou origem apagada: erro claro", async () => {
    db.media.findUnique.mockResolvedValueOnce({ id: "M1", telegramFileId: "FID", bot: { tokenEnc: "o" } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, description: "Bad Request: file is too big" }))));
    await expect(downloadDoTelegram("M1")).rejects.toThrow(/20 MB/);
    db.media.findUnique.mockResolvedValueOnce(null);
    await expect(downloadDoTelegram("SUMIU")).rejects.toThrow(/não existe mais/);
  });
});

import { beforeEach, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: () => "token" }));
const api = { sendVideo: vi.fn(), deleteMessage: vi.fn(), getFile: vi.fn() };
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api }) }));
const guardados = new Set<string>();
const bucket = {
  createSignedUrl: vi.fn(async (p: string) => ({ data: guardados.has(p) ? { signedUrl: `https://s/${p}` } : null })),
  upload: vi.fn(async (p: string) => (guardados.add(p), { error: null })),
  remove: vi.fn(),
};
vi.mock("@/utils/supabase/admin", () => ({ createAdminClient: () => ({ storage: { from: () => bucket, getBucket: async () => ({ data: {} }) } }) }));
const { capaDoVideo, removerPrevias } = await import("@/lib/media/previas");

beforeEach(() => {
  vi.clearAllMocks();
  guardados.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("jpg")));
  db.media.findUnique.mockResolvedValue({ tipo: "video", telegramFileId: "f", bot: { tokenEnc: "t", vaultChatId: "-100" } });
  api.sendVideo.mockResolvedValue({ message_id: 7, video: { thumbnail: { file_id: "th" } } });
  api.deleteMessage.mockResolvedValue(true);
  api.getFile.mockResolvedValue({ file_path: "a.jpg" });
});

it("busca a capa uma vez, apaga a mensagem do cofre e depois usa a guardada", async () => {
  expect(await capaDoVideo("m1")).toBe("https://s/m1.jpg");
  expect(api.sendVideo).toHaveBeenCalledWith("-100", "f", { disable_notification: true });
  expect(api.deleteMessage).toHaveBeenCalledWith("-100", 7);
  expect(await capaDoVideo("m1")).toBe("https://s/m1.jpg");
  expect(api.sendVideo).toHaveBeenCalledTimes(1);
});

it("vídeo sem capa: devolve null e mesmo assim apaga a mensagem", async () => {
  api.sendVideo.mockResolvedValue({ message_id: 8, video: {} });
  expect(await capaDoVideo("m1")).toBeNull();
  expect(api.deleteMessage).toHaveBeenCalledWith("-100", 8);
});

it("vídeo do Drive: usa a miniatura do Drive e não manda nada ao cofre", async () => {
  vi.stubEnv("GOOGLE_DRIVE_API_KEY", "k");
  db.media.findUnique.mockResolvedValue({ tipo: "video", telegramFileId: "f", source: "gdrive", sourceRef: "arq", bot: { tokenEnc: "t", vaultChatId: "-100" } });
  const http = vi.fn(async (u: string | URL) =>
    String(u).includes("/drive/v3/files/arq") ? Response.json({ thumbnailLink: "https://lh3.googleusercontent.com/x=s220" }) : new Response("jpg", { headers: { "content-type": "image/jpeg" } }));
  vi.stubGlobal("fetch", http);
  expect(await capaDoVideo("m1")).toBe("https://s/m1.jpg");
  expect(String(http.mock.calls[1][0])).toBe("https://lh3.googleusercontent.com/x=s480");
  expect(api.sendVideo).not.toHaveBeenCalled();
  // Drive sem miniatura: tenta a do Telegram, como antes
  guardados.clear();
  http.mockImplementation(async () => Response.json({}));
  await capaDoVideo("m1");
  expect(api.sendVideo).toHaveBeenCalledTimes(1);
  vi.unstubAllEnvs();
});

it("foto ou bot sem cofre: não manda nada ao Telegram", async () => {
  db.media.findUnique.mockResolvedValueOnce({ tipo: "photo", telegramFileId: "f", bot: { tokenEnc: "t", vaultChatId: "-100" } });
  expect(await capaDoVideo("m2")).toBeNull();
  db.media.findUnique.mockResolvedValueOnce({ tipo: "video", telegramFileId: "f", bot: { tokenEnc: "t", vaultChatId: null } });
  expect(await capaDoVideo("m3")).toBeNull();
  expect(api.sendVideo).not.toHaveBeenCalled();
});

it("excluir a mídia apaga a cópia e a capa", async () => {
  await removerPrevias(["m1"]);
  expect(bucket.remove).toHaveBeenCalledWith(["m1.mp4", "m1.jpg"]);
});

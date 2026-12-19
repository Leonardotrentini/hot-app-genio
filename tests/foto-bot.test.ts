import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: () => "TOKEN" }));
const api = { getMe: vi.fn(), getUserProfilePhotos: vi.fn(), getFile: vi.fn() };
vi.mock("grammy", async (original) => ({
  ...(await original<typeof import("grammy")>()),
  Bot: class {
    api = api;
  },
}));
const { GET } = await import("@/app/api/bots/[id]/photo/route");

const chamar = (headers: Record<string, string> = {}) =>
  GET(new Request("http://x/api/bots/b1/photo", { headers }), { params: Promise.resolve({ id: "b1" }) });
const baixar = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", baixar);
  db.bot.findUnique.mockResolvedValue({ tokenEnc: "cifrado" });
  api.getMe.mockResolvedValue({ id: 77 });
  api.getUserProfilePhotos.mockResolvedValue({
    photos: [[160, 320, 640].map((w) => ({ width: w, file_id: `f${w}`, file_unique_id: `u${w}` }))],
  });
  api.getFile.mockResolvedValue({ file_path: "photos/1.jpg" });
  baixar.mockImplementation(async () => new Response("jpeg"));
});
afterEach(() => vi.unstubAllGlobals());

describe("foto do bot no painel", () => {
  it("devolve a foto atual do próprio bot", async () => {
    const r = await chamar();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(await r.text()).toBe("jpeg");
    expect(api.getUserProfilePhotos).toHaveBeenCalledWith(77, { limit: 1 });
    expect(api.getFile).toHaveBeenCalledWith("f320");
  });
  it("foto igual: 304 sem baixar de novo", async () => {
    const r = await chamar({ "if-none-match": '"u320"' });
    expect(r.status).toBe(304);
    expect(baixar).not.toHaveBeenCalled();
  });
  it("sem foto: 204", async () => {
    api.getUserProfilePhotos.mockResolvedValue({ photos: [] });
    expect((await chamar()).status).toBe(204);
  });
  it("falha do Telegram: 502 sem vazar o token", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    baixar.mockImplementation(async () => new Response("", { status: 404 }));
    const r = await chamar();
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("TOKEN");
  });
});

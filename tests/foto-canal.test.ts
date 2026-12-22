import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: () => "TOKEN" }));
const api = { getChat: vi.fn(), getFile: vi.fn() };
vi.mock("grammy", async (original) => ({
  ...(await original<typeof import("grammy")>()),
  Bot: class {
    api = api;
  },
}));
const { GET } = await import("@/app/api/channels/[id]/photo/route");
const chamar = (headers: Record<string, string> = {}) =>
  GET(new Request("http://x/api/channels/c1/photo", { headers }), { params: Promise.resolve({ id: "c1" }) });
const baixar = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", baixar);
  db.channel.findUnique.mockResolvedValue({ chatId: "-1001", bot: { tokenEnc: "cifrado" } });
  api.getChat.mockResolvedValue({ photo: { small_file_id: "f1", small_file_unique_id: "u1" } });
  api.getFile.mockResolvedValue({ file_path: "photos/1.jpg" });
  baixar.mockImplementation(async () => new Response("jpeg"));
});
afterEach(() => vi.unstubAllGlobals());

describe("foto do canal na prévia", () => {
  it("devolve a foto; igual à anterior, 304 sem baixar", async () => {
    const r = await chamar();
    expect([r.status, await r.text()]).toEqual([200, "jpeg"]);
    baixar.mockClear();
    expect((await chamar({ "if-none-match": '"u1"' })).status).toBe(304);
    expect(baixar).not.toHaveBeenCalled();
  });
  it("sem foto ou canal pendente: 204", async () => {
    api.getChat.mockResolvedValue({});
    expect((await chamar()).status).toBe(204);
    api.getChat.mockClear();
    db.channel.findUnique.mockResolvedValue({ chatId: "pending:x", bot: { tokenEnc: "c" } });
    expect((await chamar()).status).toBe(204);
    expect(api.getChat).not.toHaveBeenCalled();
  });
  it("falha do Telegram: 502 sem vazar o token", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    baixar.mockImplementation(async () => new Response("", { status: 404 }));
    const r = await chamar();
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("TOKEN");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const PUB = "https://sb.supabase.co/storage/v1/object/public/previas-media/";
const storage = {
  createSignedUploadUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://sb/upload/${path}?token=t`, path }, error: null })),
  upload: vi.fn(async (_path: string, _body: unknown, _opts?: unknown) => ({ error: null })),
  getPublicUrl: (path: string) => ({ data: { publicUrl: `${PUB}${path}` } }),
};
vi.mock("@/utils/supabase/admin", () => ({ createAdminClient: () => ({ storage: { from: () => storage } }) }));

const updateStep = vi.fn(async (id: string, patch: object) => ({ id, ...patch }));
vi.mock("@/lib/flow-steps", () => ({
  updateStep,
  ehAudioDeVoz: (u: string) => /\.(ogg|oga|opus)$/i.test(new URL(u).pathname),
}));

const a = await import("@/lib/flow-audio");

beforeEach(() => {
  vi.clearAllMocks();
  db.flowStep.findUnique.mockResolvedValue({ id: "S1" });
});

describe("áudio da etapa pelo MCP", () => {
  it("upload do computador: URL assinada + link público do mesmo arquivo", async () => {
    const r = await a.prepararUploadAudio({ nome: "audio 01.ogg" });
    expect(r.contentType).toBe("audio/ogg");
    expect(r.audioUrl).toMatch(new RegExp(`^${PUB}audios/\\d{4}-\\d{2}-\\d{2}/[\\w-]+\\.ogg$`));
    expect(r.uploadUrl).toContain(r.audioUrl.slice(PUB.length));
    await expect(a.prepararUploadAudio({ nome: "video.mp4" })).rejects.toThrow(/Formato/);
  });

  it("anexa o áudio que já subiu: confere se chegou e liga à etapa como voz", async () => {
    const url = `${PUB}audios/2026-12-18/x.ogg`;
    const fetcher = vi.fn(async () => new Response(null, { status: 200 }));
    const r = await a.anexarAudioEtapa({ stepId: "S1", audio: url }, fetcher as never);
    expect(fetcher).toHaveBeenCalledWith(url, { method: "HEAD" });
    expect(updateStep).toHaveBeenCalledWith("S1", { audioUrl: url });
    expect(r.audio).toBe("mensagem de voz");

    const faltando = vi.fn(async () => new Response(null, { status: 404 }));
    await expect(a.anexarAudioEtapa({ stepId: "S1", audio: url }, faltando as never)).rejects.toThrow(/upload terminou/);
  });

  it("link externo: baixa, guarda no Storage e liga; tira com null", async () => {
    const fetcher = vi.fn(async (_u: string) => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } }));
    const r = await a.anexarAudioEtapa({ stepId: "S1", audio: "https://www.dropbox.com/s/abc/oi.mp3?dl=0" }, fetcher as never);
    expect(String(fetcher.mock.calls[0][0])).toContain("dl=1");
    expect(storage.upload.mock.calls[0][0]).toMatch(/^audios\/.+\.mp3$/);
    expect(r.audio).toBe("arquivo de áudio");

    await a.anexarAudioEtapa({ stepId: "S1", audio: null });
    expect(updateStep).toHaveBeenLastCalledWith("S1", { audioUrl: null });
  });

  it("recusa o que não é áudio, link interno e etapa inexistente", async () => {
    const html = vi.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(a.anexarAudioEtapa({ stepId: "S1", audio: "https://exemplo.com/pagina" }, html as never)).rejects.toThrow(/não é de um áudio/);
    await expect(a.anexarAudioEtapa({ stepId: "S1", audio: "https://127.0.0.1/a.mp3" })).rejects.toThrow(/bloqueada/);
    db.flowStep.findUnique.mockResolvedValueOnce(null);
    await expect(a.anexarAudioEtapa({ stepId: "X", audio: null })).rejects.toThrow(/não encontrada/);
  });
});

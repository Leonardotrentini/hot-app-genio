import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const storage = {
  getBucket: vi.fn(async () => ({ data: { id: "biblioteca-envios" } })),
  createBucket: vi.fn(),
  from: vi.fn(() => bucket),
};
const bucket = {
  createSignedUploadUrl: vi.fn(async (path: string) => ({ data: { path, token: `tok-${path}` }, error: null })),
  remove: vi.fn(async () => ({ error: null })),
  download: vi.fn(),
};
vi.mock("@/utils/supabase/admin", () => ({ createAdminClient: () => ({ storage }) }));

const up = await import("@/lib/media/uploads");
const MB = 1024 * 1024;

beforeEach(() => {
  vi.clearAllMocks();
  db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100", vaultStatus: "ok" });
  db.channel.findMany.mockResolvedValue([]);
  db.mediaImportJob.create.mockResolvedValue({ id: "job1" });
  db.media.findFirst.mockResolvedValue({ ordem: 7 });
  let n = 0;
  db.media.create.mockImplementation(async () => ({ id: `m${++n}` }));
});

describe("upload em massa do computador", () => {
  it("recusa o que não é foto/vídeo ou passa de 50 MB", () => {
    expect(up.rejectReason({ name: "a.mp4", size: 10 * MB })).toBeNull();
    expect(up.rejectReason({ name: "pack.zip", size: 1 })).toMatch(/não é foto nem vídeo/);
    expect(up.rejectReason({ name: "big.mov", size: 60 * MB })).toMatch(/limite de 50 MB/);
  });

  it("cria os itens como 'uploading', continua a ordem da pasta e devolve só as assinaturas", async () => {
    const r = await up.startUploads({
      botId: "b1",
      pasta: "Vídeos VIP",
      files: [
        { name: "1.mp4", size: 5 * MB, mime: "video/mp4" },
        { name: "capa.jpg", size: 1 * MB, mime: "image/jpeg" },
        { name: "tudo.zip", size: 5 * MB },
      ],
    });
    expect(r.jobId).toBe("job1");
    expect(r.recusados).toEqual([{ nome: "tudo.zip", motivo: expect.stringMatching(/não é foto/) }]);
    expect(r.itens.map((i) => i.nome)).toEqual(["1.mp4", "capa.jpg"]);
    const rows = db.media.create.mock.calls.map((c) => c[0].data);
    expect(rows.map((d) => [d.pasta, d.ordem, d.tipo, d.status, d.source])).toEqual([
      ["vídeos-vip", 8, "video", "uploading", "upload"],
      ["vídeos-vip", 9, "photo", "uploading", "upload"],
    ]);
    expect(rows[0].sourceRef).toMatch(/^b1\/.+\.mp4$/);
    expect(db.mediaImportJob.create.mock.calls[0][0].data).toMatchObject({ source: "upload", total: 2 });
  });

  it("bloqueia se o cofre estiver quebrado", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100", vaultStatus: "quebrado", vaultError: "x" });
    await expect(up.startUploads({ botId: "b1", pasta: "v", files: [{ name: "1.mp4", size: 1 }] })).rejects.toThrow(/Cofre quebrado/);
    expect(db.media.create).not.toHaveBeenCalled();
  });

  it("finalizar: enviados entram na fila; falhas viram erro e o temporário é apagado", async () => {
    db.media.updateMany.mockResolvedValue({ count: 2 });
    db.media.findFirst.mockResolvedValue({ id: "m3", sourceRef: "b1/x.mp4" });
    const r = await up.finishUploads({ botId: "b1", ok: ["m1", "m2"], falhou: [{ id: "m3", erro: "rede" }] });
    expect(r).toEqual({ naFila: 2 });
    expect(db.media.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: { in: ["m1", "m2"] }, botId: "b1", status: "uploading" },
      data: { status: "pending" },
    });
    expect(db.media.update.mock.calls[0][0].data).toMatchObject({ status: "error" });
    expect(bucket.remove).toHaveBeenCalledWith(["b1/x.mp4"]);
  });

  it("envios abandonados há mais de 3 h viram erro e o temporário é apagado", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m9", sourceRef: "b1/9.mp4" }]);
    expect(await up.expireStaleUploads()).toBe(1);
    expect(bucket.remove).toHaveBeenCalledWith(["b1/9.mp4"]);
  });
});

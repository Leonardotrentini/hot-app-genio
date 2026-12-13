import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, json } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { listDrive, listDropbox, planImport, dropboxDirectUrl, MB, retryTiming } = await import("@/lib/media/sources");
const { importFromUrl, retryMedia, deleteMedia } = await import("@/lib/media/library");
retryTiming.delaysMs = [0, 0];

const ENV = { ...process.env };
beforeEach(() => {
  vi.clearAllMocks();
  db.bot.findUnique.mockResolvedValue({ id: "bot1", vaultChatId: "-100123", tokenEnc: "x" });
  db.media.findMany.mockResolvedValue([]);
  db.mediaImportJob.create.mockResolvedValue({ id: "job1" });
});
afterEach(() => {
  process.env = { ...ENV };
});

// ── Google Drive ──
function driveFetch() {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const q = new URL(url).searchParams.get("q") || "";
    if (q.includes("'ROOT'")) {
      return json({
        files: [
          { id: "f10", name: "10.jpg", mimeType: "image/jpeg", size: "1000" },
          { id: "f2", name: "2.jpg", mimeType: "image/jpeg", size: "1000" },
          { id: "sub", name: "Semana 1", mimeType: "application/vnd.google-apps.folder" },
          { id: "doc", name: "notas", mimeType: "application/vnd.google-apps.document" },
        ],
      });
    }
    if (q.includes("'sub'")) {
      return json({ files: [{ id: "v1", name: "video 1.mp4", mimeType: "video/mp4", size: "5000" }] });
    }
    return json({}, { status: 404 });
  });
  return { fn, calls };
}

describe("importação Google Drive", () => {
  it("lista a pasta e subpastas, ignora Docs nativos e não vaza a chave em erros", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "drive-key-secreta";
    delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    const { fn, calls } = driveFetch();
    const entries = await listDrive("https://drive.google.com/drive/folders/ROOT?usp=sharing", fn);
    expect(entries.map((e) => [e.subpasta, e.nomeArquivo])).toEqual([
      ["", "10.jpg"],
      ["", "2.jpg"],
      ["Semana 1", "video 1.mp4"],
    ]);
    expect(calls.every((c) => c.includes("key=drive-key-secreta"))).toBe(true);

    const bad = vi.fn(async () => json({}, { status: 403 }));
    await expect(listDrive("https://drive.google.com/drive/folders/X", bad)).rejects.toThrow(/Sem acesso/);
    await expect(listDrive("https://drive.google.com/drive/folders/X", bad)).rejects.not.toThrow(/drive-key/);
  });

  it("ordena de forma natural e cria as linhas na fila com a pasta de cada subpasta", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const { fn } = driveFetch();
    const r = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/ROOT", pasta: "Prévias" }, fn);
    expect(r).toMatchObject({ jobId: "job1", total: 3, acimaDoLimite: 0 });
    const rows = db.media.createMany.mock.calls[0][0].data;
    expect(rows.map((m: { pasta: string; nomeArquivo: string; ordem: number; tipo: string; status: string }) => [m.pasta, m.nomeArquivo, m.ordem, m.tipo, m.status])).toEqual([
      ["prévias", "2.jpg", 1, "photo", "pending"],
      ["prévias", "10.jpg", 2, "photo", "pending"],
      ["semana-1", "video 1.mp4", 1, "video", "pending"],
    ]);
  });

  it("exige canal-cofre definido", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "bot1", vaultChatId: null });
    await expect(importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/ROOT" })).rejects.toThrow(
      /Cofre não definido/,
    );
  });
});

// ── Dropbox ──
describe("prévia (escanear antes de importar)", () => {
  it("dryRun conta vídeos/fotos por pasta e não cria nada", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const { fn } = driveFetch();
    const r = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/ROOT", pasta: "videos", dryRun: true }, fn);
    expect(r).toMatchObject({ dryRun: true, origem: "gdrive", total: 3, videos: 1, fotos: 2, porPasta: { videos: 2, "semana-1": 1 } });
    expect(db.mediaImportJob.create).not.toHaveBeenCalled();
    expect(db.media.createMany).not.toHaveBeenCalled();
  });
});

describe("importação Dropbox", () => {
  it("usa get_shared_link_metadata + list_folder (com paginação e subpastas)", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "dbx-token";
    const bodies: Record<string, unknown>[] = [];
    const fn = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}"));
      bodies.push({ url, ...body });
      if (url.endsWith("sharing/get_shared_link_metadata")) return json({ ".tag": "folder", name: "Pack" });
      if (url.endsWith("files/list_folder") && body.path === "")
        return json({ entries: [{ ".tag": "file", name: "b 2.jpg", size: 10 }], cursor: "c1", has_more: true });
      if (url.endsWith("files/list_folder/continue"))
        return json({ entries: [{ ".tag": "folder", name: "Extras" }], cursor: "c2", has_more: false });
      if (url.endsWith("files/list_folder") && body.path === "/Extras")
        return json({ entries: [{ ".tag": "file", name: "a.mp4", size: 20 }], cursor: "c3", has_more: false });
      return json({}, { status: 409 });
    });
    const link = "https://www.dropbox.com/scl/fo/abc/xyz?rlkey=1&dl=0";
    const entries = await listDropbox(link, fn);
    expect(entries.map((e) => [e.subpasta, e.nomeArquivo])).toEqual([
      ["", "b 2.jpg"],
      ["Extras", "a.mp4"],
    ]);
    const lf = bodies.find((b) => String(b.url).endsWith("files/list_folder"));
    expect(lf).toMatchObject({ shared_link: { url: link } });
    expect(JSON.parse(entries[1].sourceRef)).toEqual({ url: link, path: "/Extras/a.mp4" });
  });

  it("link de arquivo único: dl=0 vira dl=1", () => {
    expect(dropboxDirectUrl("https://www.dropbox.com/s/abc/foto.jpg?dl=0")).toBe(
      "https://www.dropbox.com/s/abc/foto.jpg?dl=1",
    );
  });

  it("sem token, importa link de arquivo único pelo download direto", async () => {
    delete process.env.DROPBOX_ACCESS_TOKEN;
    const fn = vi.fn(async (url: string) => {
      expect(url).toContain("dl=1");
      return new Response(null, { status: 200, headers: { "content-type": "video/mp4", "content-length": "1234" } });
    });
    const entries = await listDropbox("https://www.dropbox.com/s/abc/clip.mp4?dl=0", fn);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ nomeArquivo: "clip.mp4", tamanhoBytes: 1234 });
  });
});

// ── > 50 MB ──
describe("arquivo maior que 50 MB", () => {
  it("vídeo acima de 49 MB vai para a compressão; foto grande vira erro", async () => {
    const planned = planImport([
      { source: "gdrive", sourceRef: "a", nomeArquivo: "grande.mp4", subpasta: "", tamanhoBytes: 81 * MB, mimeType: "video/mp4" },
      { source: "gdrive", sourceRef: "b", nomeArquivo: "ok.mp4", subpasta: "", tamanhoBytes: 48 * MB, mimeType: "video/mp4" },
      { source: "gdrive", sourceRef: "c", nomeArquivo: "foto.png", subpasta: "", tamanhoBytes: 60 * MB, mimeType: "image/png" },
    ]);
    expect(planned.find((p) => p.nomeArquivo === "grande.mp4")).toMatchObject({ status: "compress", erro: null, pasta: "videos" });
    expect(planned.find((p) => p.nomeArquivo === "ok.mp4")!.status).toBe("pending");
    expect(planned.find((p) => p.nomeArquivo === "foto.png")).toMatchObject({ status: "error", erro: expect.stringMatching(/60\.0 MB/) });
  });

  it("importFromUrl manda o vídeo grande para o worker e mostra na prévia", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const fn = vi.fn(async () =>
      json({ files: [{ id: "g", name: "enorme.mov", mimeType: "video/quicktime", size: String(80 * MB) }] }),
    );
    const prev = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/R", dryRun: true }, fn);
    expect(prev).toMatchObject({ total: 1, vaoComprimir: 1, acimaDoLimite: 0, exemplosComprimir: ["enorme.mov"] });
    const r = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/R" }, fn);
    expect(db.mediaImportJob.create.mock.calls[0][0].data.status).toBe("queued");
    expect(db.media.createMany.mock.calls[0][0].data[0]).toMatchObject({ status: "compress", pasta: "videos" });
    expect(r).toMatchObject({ vaoComprimir: 1 });
  });
});

// ── dedupe / reimportar ──
describe("reimportar a mesma pasta", () => {
  const files = [
    { id: "pronto", name: "a.mp4", mimeType: "video/mp4", size: "1000" },
    { id: "falhou", name: "b.mp4", mimeType: "video/mp4", size: "2000" },
    { id: "novo", name: "c.mp4", mimeType: "video/mp4", size: "3000" },
    { id: "mudou", name: "d.mp4", mimeType: "video/mp4", size: "9999" },
  ];
  const fn = vi.fn(async () => json({ files }));

  it("não duplica o que está pronto, reprocessa o que tinha erro e conta na prévia", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    db.media.findMany.mockResolvedValue([
      { id: "m1", sourceRef: "pronto", status: "ready", pasta: "videos", tamanhoBytes: BigInt(1000), tamanhoOriginalBytes: null },
      { id: "m2", sourceRef: "falhou", status: "error", pasta: "", tamanhoBytes: BigInt(2000), tamanhoOriginalBytes: null },
      { id: "m3", sourceRef: "falhou", status: "error", pasta: "", tamanhoBytes: BigInt(2000), tamanhoOriginalBytes: null },
      // mesmo arquivo mas tamanho diferente (foi substituído no Drive) → entra como novo
      { id: "m4", sourceRef: "mudou", status: "ready", pasta: "videos", tamanhoBytes: BigInt(5000), tamanhoOriginalBytes: null },
    ]);
    db.media.groupBy.mockResolvedValue([{ pasta: "videos", _max: { ordem: 21 } }]);

    const prev = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/R", dryRun: true }, fn);
    expect(prev).toMatchObject({ novos: 2, jaImportados: 1, tentarDeNovo: 1, total: 3 });

    await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/R" }, fn);
    const created = db.media.createMany.mock.calls[0][0].data as { sourceRef: string; ordem: number; pasta: string }[];
    expect(created.map((c) => [c.sourceRef, c.pasta, c.ordem])).toEqual([
      // continua depois da maior ordem da pasta (21); "falhou" (sem pasta) também vem para "videos"
      ["novo", "videos", 23],
      ["mudou", "videos", 24],
    ]);
    const upd = db.media.update.mock.calls.find((c) => c[0].where.id === "m2")![0].data;
    expect(upd).toMatchObject({ status: "pending", erro: null, tentativas: 0, pasta: "videos", ordem: 22 });
    // a cópia repetida com erro (m3) é removida
    expect(db.media.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: { in: ["m3"] } }) }),
    );
  });
});

describe("tentar de novo / excluir", () => {
  it("tentar todos os erros da pasta: volta para a fila, vídeo grande vai comprimir, duplicado sai", async () => {
    db.media.findMany
      .mockResolvedValueOnce([
        { id: "e1", source: "gdrive", sourceRef: "x", status: "error", pasta: "", tipo: "video", tamanhoBytes: BigInt(10 * MB), nomeArquivo: "x.mp4" },
        { id: "e2", source: "gdrive", sourceRef: "big", status: "error", pasta: "", tipo: "video", tamanhoBytes: BigInt(81 * MB), nomeArquivo: "big.mp4" },
        { id: "e3", source: "gdrive", sourceRef: "dup", status: "error", pasta: "", tipo: "video", tamanhoBytes: BigInt(10), nomeArquivo: "dup.mp4" },
        { id: "e4", source: "upload", sourceRef: "tmp/1", status: "error", pasta: "", tipo: "video", tamanhoBytes: BigInt(10), nomeArquivo: "pc.mp4" },
      ])
      .mockResolvedValueOnce([{ source: "gdrive", sourceRef: "dup" }]) // "dup" já tem cópia pronta
      .mockResolvedValue([]);
    db.media.groupBy.mockResolvedValue([{ pasta: "videos", _max: { ordem: 5 } }]);
    db.bot.findUnique.mockResolvedValue({ startMediaId: null });

    const r = await retryMedia({ botId: "bot1", pasta: "" });
    expect(r).toMatchObject({ reenfileirados: 2, paraComprimir: 1, duplicadosRemovidos: 1 });
    expect(r.ignorados?.[0]).toMatchObject({ id: "e4" });
    const data = (id: string) => db.media.update.mock.calls.find((c) => c[0].where.id === id)![0].data;
    expect(data("e1")).toMatchObject({ status: "pending", pasta: "videos", ordem: 6 });
    expect(data("e2")).toMatchObject({ status: "compress", pasta: "videos", ordem: 7 });
  });

  it("excluir recusa mídia em uso e diz onde", async () => {
    db.media.findMany.mockResolvedValueOnce([
      { id: "m1", nomeArquivo: "livre.mp4", status: "error", source: "gdrive", sourceRef: "a" },
      { id: "m2", nomeArquivo: "no-fluxo.mp4", status: "ready", source: "gdrive", sourceRef: "b" },
      { id: "m3", nomeArquivo: "rodando.mp4", status: "compressing", source: "gdrive", sourceRef: "c" },
    ]);
    db.bot.findUnique.mockResolvedValue({ startMediaId: null });
    db.flowStep.findMany.mockImplementation(async (a: { where: { midiaId?: unknown } }) =>
      a.where.midiaId ? [{ midiaId: "m2", gatilho: "start", ordem: 1 }] : [],
    );
    const r = await deleteMedia({ botId: "bot1", ids: ["m1", "m2", "m3"] });
    expect(r.excluidos).toBe(1);
    expect(r.emUso).toEqual([{ id: "m2", nome: "no-fluxo.mp4", onde: ["etapa de fluxo (start, ordem 1)"] }]);
    expect(r.emProcessamento).toEqual([{ id: "m3", nome: "rodando.mp4" }]);
    expect(db.media.deleteMany).toHaveBeenCalledWith({ where: { botId: "bot1", id: { in: ["m1"] } } });
  });
});

describe("Drive: acesso e antivírus", () => {
  it("tenta 3 vezes em 403 e explica como compartilhar", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const fn = vi.fn(async () => json({}, { status: 403 }));
    await expect(listDrive("https://drive.google.com/drive/folders/X", fn)).rejects.toThrow(/Leitores podem baixar/);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("arquivo marcado pelo antivírus baixa com acknowledgeAbuse=true", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const { downloadDrive } = await import("@/lib/media/sources");
    const urls: string[] = [];
    const fn = vi.fn(async (u: string) => {
      urls.push(u);
      return u.includes("acknowledgeAbuse=true")
        ? new Response("bytes", { status: 200, headers: { "content-type": "video/mp4" } })
        : json({ error: { errors: [{ reason: "cannotDownloadAbusiveFile" }] } }, { status: 403 });
    });
    const res = await downloadDrive("FILE", fn);
    expect(res.status).toBe(200);
    expect(urls).toHaveLength(2);
  });
});

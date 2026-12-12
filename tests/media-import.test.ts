import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, json } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { listDrive, listDropbox, planImport, dropboxDirectUrl, MB } = await import("@/lib/media/sources");
const { importFromUrl } = await import("@/lib/media/library");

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
  it("vira status error com mensagem clara e não entra na fila", async () => {
    delete process.env.TELEGRAM_LOCAL_API_URL;
    const planned = planImport([
      { source: "gdrive", sourceRef: "a", nomeArquivo: "grande.mp4", subpasta: "", tamanhoBytes: 51 * MB, mimeType: "video/mp4" },
      { source: "gdrive", sourceRef: "b", nomeArquivo: "ok.mp4", subpasta: "", tamanhoBytes: 49 * MB, mimeType: "video/mp4" },
    ]);
    const big = planned.find((p) => p.nomeArquivo === "grande.mp4")!;
    expect(big.status).toBe("error");
    expect(big.erro).toMatch(/51\.0 MB passa do limite de 50 MB/);
    expect(planned.find((p) => p.nomeArquivo === "ok.mp4")!.status).toBe("pending");
  });

  it("com Local Bot API Server o limite sobe para 2 GB", () => {
    process.env.TELEGRAM_LOCAL_API_URL = "http://localhost:8081";
    const [p] = planImport([
      { source: "dropbox", sourceRef: "a", nomeArquivo: "x.mp4", subpasta: "", tamanhoBytes: 300 * MB, mimeType: null },
    ]);
    expect(p.status).toBe("pending");
  });

  it("importFromUrl conta os arquivos acima do limite", async () => {
    delete process.env.TELEGRAM_LOCAL_API_URL;
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const fn = vi.fn(async () =>
      json({ files: [{ id: "g", name: "enorme.mov", mimeType: "video/quicktime", size: String(80 * MB) }] }),
    );
    const r = await importFromUrl({ botId: "bot1", url: "https://drive.google.com/drive/folders/R" }, fn);
    expect(r.acimaDoLimite).toBe(1);
    expect(db.mediaImportJob.create.mock.calls[0][0].data.status).toBe("done");
    expect(db.media.createMany.mock.calls[0][0].data[0]).toMatchObject({ status: "error" });
  });
});

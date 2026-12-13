import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, json } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const src = await import("@/lib/media/sources");
const { importFromUrl } = await import("@/lib/media/library");

const FOLDER = "https://www.dropbox.com/scl/fo/abc123/def456?rlkey=xyz&dl=0";
const ENV = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.DROPBOX_REFRESH_TOKEN;
  db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100", vaultStatus: "ok" });
  db.channel.findMany.mockResolvedValue([]);
  db.media.findMany.mockResolvedValue([]);
  db.mediaImportJob.create.mockResolvedValue({ id: "job1" });
});
afterEach(() => {
  process.env = { ...ENV };
});

/** Dropbox falso: raiz com 1 foto, 1 zip, 1 arquivo sem extensão e as subpastas vip (paginada) e previas. */
function dropboxApi() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}"));
    calls.push({ url, body });
    if (url.endsWith("files/list_folder")) {
      if (body.path === "")
        return json({
          entries: [
            { ".tag": "file", name: "capa.jpg", size: 100 },
            { ".tag": "file", name: "tudo.zip", size: 98_000_000 },
            { ".tag": "file", name: "LEIAME", size: 5 },
            { ".tag": "folder", name: "vip" },
            { ".tag": "folder", name: "previas" },
          ],
          cursor: "r",
          has_more: false,
        });
      if (body.path === "/vip")
        return json({ entries: [{ ".tag": "file", name: "10.mp4", size: 10 }], cursor: "v1", has_more: true });
      if (body.path === "/previas")
        return json({ entries: [{ ".tag": "file", name: "p1.png", size: 10 }], cursor: "p", has_more: false });
    }
    if (url.endsWith("files/list_folder/continue") && body.cursor === "v1")
      return json({ entries: [{ ".tag": "file", name: "2.mp4", size: 10 }], cursor: "v2", has_more: false });
    return json({ error_summary: "path/not_found/" }, { status: 409 });
  });
  return { fn, calls };
}

describe("link de pasta do Dropbox (/scl/fo/ e /sh/)", () => {
  it("detecta os formatos novo e antigo de pasta, e não confunde com arquivo", () => {
    expect(src.isDropboxFolderLink(FOLDER)).toBe(true);
    expect(src.isDropboxFolderLink("https://www.dropbox.com/sh/abc/def?dl=0")).toBe(true);
    expect(src.isDropboxFolderLink("https://www.dropbox.com/scl/fi/abc/foto.jpg?rlkey=x&dl=0")).toBe(false);
    expect(src.isDropboxFolderLink("https://www.dropbox.com/s/abc/foto.jpg?dl=0")).toBe(false);
  });

  it("sem token: erro claro e NADA é baixado (nada de dl=1/ZIP)", async () => {
    delete process.env.DROPBOX_ACCESS_TOKEN;
    const fetchFn = vi.fn();
    await expect(src.listDropbox(FOLDER, fetchFn)).rejects.toThrow(/sharing\.read e files\.content\.read/);
    await expect(src.listDropbox("https://www.dropbox.com/sh/abc/def?dl=0", fetchFn)).rejects.toThrow(/token/);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(importFromUrl({ botId: "b1", url: FOLDER }, fetchFn)).rejects.toThrow(/token/);
    expect(db.media.createMany).not.toHaveBeenCalled();
  });

  it("com token: list_folder (recursive false) na raiz e em cada subpasta, paginando com continue", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const { fn, calls } = dropboxApi();
    const entries = await src.listDropbox(FOLDER, fn);
    // pasta: nem chama get_shared_link_metadata nem baixa com dl=1
    expect(calls.some((c) => c.url.includes("get_shared_link_metadata") || c.url.includes("dl=1"))).toBe(false);
    const lf = calls.filter((c) => c.url.endsWith("files/list_folder"));
    expect(lf.map((c) => c.body.path)).toEqual(["", "/vip", "/previas"]);
    expect(lf[0].body).toEqual({ path: "", shared_link: { url: FOLDER }, recursive: false });
    expect(entries.map((e) => `${e.subpasta}|${e.nomeArquivo}`)).toEqual([
      "|capa.jpg",
      "|tudo.zip",
      "|LEIAME",
      "vip|10.mp4",
      "vip|2.mp4",
      "previas|p1.png",
    ]);
  });

  it("baixa cada arquivo com get_shared_link_file (url + path da subpasta)", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const fn = vi.fn(async () => new Response("x", { status: 200 }));
    await src.downloadDropbox(JSON.stringify({ url: FOLDER, path: "/vip/2.mp4" }), fn);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://content.dropboxapi.com/2/sharing/get_shared_link_file");
    const headers = init.headers as Record<string, string>;
    expect(JSON.parse(headers["Dropbox-API-Arg"])).toEqual({ url: FOLDER, path: "/vip/2.mp4" });
    expect(headers.authorization).toBe("Bearer t");
  });

  it("nunca baixa link de pasta direto, mesmo se o item não tiver path", async () => {
    await expect(src.downloadDropbox(JSON.stringify({ url: FOLDER, path: "" }), vi.fn())).rejects.toThrow(/ZIP/);
  });
});

describe("só foto e vídeo entram na biblioteca", () => {
  it("zip e arquivo sem extensão são ignorados; ordem natural mantida", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const { fn } = dropboxApi();
    const r = await importFromUrl({ botId: "b1", url: FOLDER }, fn);
    expect(r).toMatchObject({ total: 4, ignoradosNaoMidia: 2, exemplosIgnorados: ["tudo.zip", "LEIAME"] });
    const rows = db.media.createMany.mock.calls[0][0].data as { pasta: string; nomeArquivo: string; ordem: number; tipo: string }[];
    expect(rows.map((m) => `${m.pasta}|${m.nomeArquivo}|${m.ordem}|${m.tipo}`)).toEqual([
      "previas|p1.png|1|photo",
      "videos|capa.jpg|1|photo", // solto na raiz → pasta padrão "videos"
      "vip|2.mp4|1|video",
      "vip|10.mp4|2|video",
    ]);
    expect(rows.some((m) => /zip|LEIAME/.test(m.nomeArquivo))).toBe(false);
  });

  it("link só com zip: erro e nada criado", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const fn = vi.fn(async () => json({ entries: [{ ".tag": "file", name: "pack.zip", size: 1 }], cursor: "c", has_more: false }));
    await expect(importFromUrl({ botId: "b1", url: FOLDER }, fn)).rejects.toThrow(/Nenhuma foto ou vídeo/);
    expect(db.mediaImportJob.create).not.toHaveBeenCalled();
  });

  it("isMediaFileName", () => {
    expect(src.isMediaFileName("a.JPG")).toBe(true);
    expect(src.isMediaFileName("v.mov")).toBe(true);
    expect(src.isMediaFileName("pack.zip")).toBe(false);
    expect(src.isMediaFileName("def456")).toBe(false);
    expect(src.isMediaFileName("doc.pdf")).toBe(false);
  });
});

describe("parâmetro subpasta", () => {
  it("Dropbox: lista só a subpasta pedida (path /vip) e usa o nome como pasta", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const { fn, calls } = dropboxApi();
    const r = await importFromUrl({ botId: "b1", url: FOLDER, subpasta: "/vip/" }, fn);
    expect(calls.filter((c) => c.url.endsWith("files/list_folder")).map((c) => c.body.path)).toEqual(["/vip"]);
    expect(r).toMatchObject({ total: 2, porPasta: { vip: 2 } });
  });

  it("Dropbox: subpasta inexistente dá erro claro", async () => {
    process.env.DROPBOX_ACCESS_TOKEN = "t";
    const { fn } = dropboxApi();
    await expect(importFromUrl({ botId: "b1", url: FOLDER, subpasta: "nao-existe" }, fn)).rejects.toThrow(/não encontrad/);
  });

  it("Drive: acha a subpasta pelo nome e lista só ela", async () => {
    process.env.GOOGLE_DRIVE_API_KEY = "k";
    const fn = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams.get("q") || "";
      if (q.includes("'ROOT'") && q.includes("folder")) return json({ files: [{ id: "VIPID", name: "VIP", mimeType: "application/vnd.google-apps.folder" }] });
      if (q.includes("'VIPID'")) return json({ files: [{ id: "f1", name: "1.jpg", mimeType: "image/jpeg", size: "10" }] });
      return json({ files: [] });
    });
    const entries = await src.listDrive("https://drive.google.com/drive/folders/ROOT", fn, { subpasta: "vip" });
    expect(entries).toEqual([expect.objectContaining({ nomeArquivo: "1.jpg", subpasta: "vip" })]);
  });
});

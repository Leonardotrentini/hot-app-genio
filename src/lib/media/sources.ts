/**
 * Leitura de pastas/arquivos do Google Drive e do Dropbox.
 * Tudo recebe `fetchImpl` para poder ser testado sem rede.
 * Credenciais vêm só de variáveis de ambiente e nunca aparecem em mensagens de erro.
 */
import { SignJWT, importPKCS8 } from "jose";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SourceEntry = {
  source: "gdrive" | "dropbox";
  /** Referência interna para baixar o arquivo depois (id do Drive / JSON do Dropbox). */
  sourceRef: string;
  nomeArquivo: string;
  /** Caminho da subpasta relativo à pasta compartilhada ("" = raiz). */
  subpasta: string;
  tamanhoBytes: number;
  mimeType: string | null;
};

export const MB = 1024 * 1024;

/** Limite de upload: 50 MB na Bot API oficial; até 2 GB com Local Bot API Server. */
export function uploadLimitBytes() {
  return process.env.TELEGRAM_LOCAL_API_URL ? 2000 * MB : 50 * MB;
}

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
export const naturalCompare = (a: string, b: string) => collator.compare(a, b);

export function detectTipo(nome: string, mime: string | null, tamanhoBytes: number): "photo" | "video" | "document" {
  const ext = nome.toLowerCase().split(".").pop() || "";
  const m = (mime || "").toLowerCase();
  const isImage = ["jpg", "jpeg", "png", "webp"].includes(ext) || /^image\/(jpe?g|png|webp)$/.test(m);
  const isVideo = ["mp4", "mov", "m4v", "webm"].includes(ext) || m.startsWith("video/");
  // sendPhoto aceita até 10 MB; foto maior vai como documento (sem compressão)
  if (isImage) return tamanhoBytes > 10 * MB ? "document" : "photo";
  if (isVideo) return "video";
  return "document";
}

/** Erro "limpo" para o usuário: sem URL, token ou corpo de resposta. */
export class SourceError extends Error {}

// ───────────────────────── Google Drive ─────────────────────────

export function parseDriveUrl(url: string): { kind: "folder" | "file"; id: string } | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.com$/.test(u.hostname)) return null;
    const folder = u.pathname.match(/\/folders\/([\w-]+)/);
    if (folder) return { kind: "folder", id: folder[1] };
    const file = u.pathname.match(/\/file\/d\/([\w-]+)/);
    if (file) return { kind: "file", id: file[1] };
    const id = u.searchParams.get("id");
    if (id) return { kind: u.pathname.includes("folder") ? "folder" : "file", id };
  } catch {
    // URL inválida
  }
  return null;
}

let cachedGoogleToken: { token: string; exp: number } | null = null;

async function googleAuth(fetchImpl: FetchLike): Promise<{ header?: string; key?: string }> {
  const sa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (sa) {
    if (cachedGoogleToken && cachedGoogleToken.exp > Date.now() + 60_000) {
      return { header: `Bearer ${cachedGoogleToken.token}` };
    }
    let creds: { client_email: string; private_key: string };
    try {
      creds = JSON.parse(sa);
    } catch {
      throw new SourceError("GOOGLE_SERVICE_ACCOUNT_JSON inválido");
    }
    const now = Math.floor(Date.now() / 1000);
    const key = await importPKCS8(creds.private_key, "RS256");
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/drive.readonly" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(creds.client_email)
      .setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(key);
    const res = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    if (!res.ok) throw new SourceError("Falha ao autenticar a service account do Google");
    const data = (await res.json()) as { access_token: string; expires_in: number };
    cachedGoogleToken = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
    return { header: `Bearer ${data.access_token}` };
  }
  const apiKey = process.env.GOOGLE_DRIVE_API_KEY;
  if (apiKey) return { key: apiKey };
  throw new SourceError(
    "Google Drive não configurado: defina GOOGLE_DRIVE_API_KEY ou GOOGLE_SERVICE_ACCOUNT_JSON no servidor",
  );
}

async function driveGet(path: string, params: Record<string, string>, fetchImpl: FetchLike) {
  const auth = await googleAuth(fetchImpl);
  const qs = new URLSearchParams({ ...params, ...(auth.key ? { key: auth.key } : {}) });
  const res = await fetchImpl(`https://www.googleapis.com/drive/v3/${path}?${qs}`, {
    headers: auth.header ? { authorization: auth.header } : {},
  });
  if (res.status === 404 || res.status === 403) {
    throw new SourceError(
      "Sem acesso à pasta/arquivo do Drive. Compartilhe com “qualquer pessoa com o link” ou com o e-mail da service account.",
    );
  }
  if (!res.ok) throw new SourceError(`Google Drive respondeu ${res.status}`);
  return res;
}

type DriveFile = { id: string; name: string; mimeType: string; size?: string };
const FOLDER_MIME = "application/vnd.google-apps.folder";

export async function listDrive(url: string, fetchImpl: FetchLike = fetch): Promise<SourceEntry[]> {
  const parsed = parseDriveUrl(url);
  if (!parsed) throw new SourceError("Link do Google Drive não reconhecido");
  const toEntry = (f: DriveFile, subpasta: string): SourceEntry => ({
    source: "gdrive",
    sourceRef: f.id,
    nomeArquivo: f.name,
    subpasta,
    tamanhoBytes: Number(f.size || 0),
    mimeType: f.mimeType || null,
  });

  if (parsed.kind === "file") {
    const res = await driveGet(
      `files/${parsed.id}`,
      { fields: "id,name,mimeType,size", supportsAllDrives: "true" },
      fetchImpl,
    );
    const f = (await res.json()) as DriveFile;
    if (f.mimeType === FOLDER_MIME) return listDriveFolder(f.id, "", fetchImpl, toEntry, 0);
    return [toEntry(f, "")];
  }
  return listDriveFolder(parsed.id, "", fetchImpl, toEntry, 0);
}

async function listDriveFolder(
  folderId: string,
  subpasta: string,
  fetchImpl: FetchLike,
  toEntry: (f: DriveFile, sub: string) => SourceEntry,
  depth: number,
): Promise<SourceEntry[]> {
  if (depth > 5) return [];
  const out: SourceEntry[] = [];
  let pageToken: string | undefined;
  do {
    const res = await driveGet(
      "files",
      {
        q: `'${folderId}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,mimeType,size)",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        ...(pageToken ? { pageToken } : {}),
      },
      fetchImpl,
    );
    const data = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
    for (const f of data.files || []) {
      if (f.mimeType === FOLDER_MIME) {
        const sub = subpasta ? `${subpasta}/${f.name}` : f.name;
        out.push(...(await listDriveFolder(f.id, sub, fetchImpl, toEntry, depth + 1)));
      } else if (!f.mimeType.startsWith("application/vnd.google-apps.")) {
        // Docs/Planilhas nativos do Google não são mídia
        out.push(toEntry(f, subpasta));
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return out;
}

export async function downloadDrive(fileId: string, fetchImpl: FetchLike = fetch) {
  return driveGet(`files/${fileId}`, { alt: "media", supportsAllDrives: "true" }, fetchImpl);
}

// ───────────────────────── Dropbox ─────────────────────────

export function isDropboxUrl(url: string) {
  try {
    return /(^|\.)dropbox\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Link de arquivo único: dl=0 → dl=1 (download direto). */
export function dropboxDirectUrl(url: string) {
  const u = new URL(url);
  u.searchParams.set("dl", "1");
  return u.toString();
}

let cachedDropboxToken: { token: string; exp: number } | null = null;

async function dropboxToken(fetchImpl: FetchLike): Promise<string | null> {
  if (process.env.DROPBOX_REFRESH_TOKEN && process.env.DROPBOX_APP_KEY && process.env.DROPBOX_APP_SECRET) {
    if (cachedDropboxToken && cachedDropboxToken.exp > Date.now() + 60_000) return cachedDropboxToken.token;
    const res = await fetchImpl("https://api.dropboxapi.com/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: process.env.DROPBOX_REFRESH_TOKEN,
        client_id: process.env.DROPBOX_APP_KEY,
        client_secret: process.env.DROPBOX_APP_SECRET,
      }).toString(),
    });
    if (!res.ok) throw new SourceError("Falha ao renovar o token do Dropbox");
    const d = (await res.json()) as { access_token: string; expires_in: number };
    cachedDropboxToken = { token: d.access_token, exp: Date.now() + d.expires_in * 1000 };
    return d.access_token;
  }
  return process.env.DROPBOX_ACCESS_TOKEN || null;
}

async function dropboxRpc(endpoint: string, body: unknown, token: string, fetchImpl: FetchLike) {
  const res = await fetchImpl(`https://api.dropboxapi.com/2/${endpoint}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 409) throw new SourceError("Link do Dropbox inválido, expirado ou sem permissão");
  if (res.status === 401) throw new SourceError("Token do Dropbox inválido (DROPBOX_ACCESS_TOKEN)");
  if (!res.ok) throw new SourceError(`Dropbox respondeu ${res.status}`);
  return res.json();
}

type DbxEntry = { ".tag": "file" | "folder"; name: string; size?: number };

export async function listDropbox(url: string, fetchImpl: FetchLike = fetch): Promise<SourceEntry[]> {
  if (!isDropboxUrl(url)) throw new SourceError("Link do Dropbox não reconhecido");
  const token = await dropboxToken(fetchImpl);
  const ref = (path: string) => JSON.stringify({ url, path });

  if (!token) {
    // Sem token só dá para importar link de ARQUIVO (download direto com dl=1)
    const head = await fetchImpl(dropboxDirectUrl(url), { method: "HEAD", redirect: "follow" });
    if (!head.ok) throw new SourceError("Não consegui acessar o link do Dropbox");
    const type = head.headers.get("content-type") || "";
    if (type.includes("zip") || type.includes("text/html")) {
      throw new SourceError("Para importar PASTA do Dropbox defina DROPBOX_ACCESS_TOKEN no servidor");
    }
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "arquivo");
    return [
      {
        source: "dropbox",
        sourceRef: ref(""),
        nomeArquivo: name,
        subpasta: "",
        tamanhoBytes: Number(head.headers.get("content-length") || 0),
        mimeType: type || null,
      },
    ];
  }

  const meta = (await dropboxRpc("sharing/get_shared_link_metadata", { url }, token, fetchImpl)) as DbxEntry;
  if (meta[".tag"] === "file") {
    return [
      {
        source: "dropbox",
        sourceRef: ref(""),
        nomeArquivo: meta.name,
        subpasta: "",
        tamanhoBytes: meta.size || 0,
        mimeType: null,
      },
    ];
  }

  const out: SourceEntry[] = [];
  async function walk(path: string, subpasta: string, depth: number) {
    if (depth > 5) return;
    let data = (await dropboxRpc(
      "files/list_folder",
      { path, shared_link: { url } },
      token!,
      fetchImpl,
    )) as { entries: DbxEntry[]; cursor: string; has_more: boolean };
    const entries: DbxEntry[] = [...data.entries];
    while (data.has_more) {
      data = (await dropboxRpc("files/list_folder/continue", { cursor: data.cursor }, token!, fetchImpl)) as typeof data;
      entries.push(...data.entries);
    }
    for (const e of entries) {
      const childPath = `${path}/${e.name}`;
      if (e[".tag"] === "folder") {
        await walk(childPath, subpasta ? `${subpasta}/${e.name}` : e.name, depth + 1);
      } else {
        out.push({
          source: "dropbox",
          sourceRef: ref(childPath),
          nomeArquivo: e.name,
          subpasta,
          tamanhoBytes: e.size || 0,
          mimeType: null,
        });
      }
    }
  }
  await walk("", "", 0);
  return out;
}

export async function downloadDropbox(sourceRef: string, fetchImpl: FetchLike = fetch) {
  const { url, path } = JSON.parse(sourceRef) as { url: string; path: string };
  const token = await dropboxToken(fetchImpl);
  if (!token || !path) {
    const res = await fetchImpl(dropboxDirectUrl(url), { redirect: "follow" });
    if (!res.ok) throw new SourceError(`Download do Dropbox falhou (${res.status})`);
    return res;
  }
  const res = await fetchImpl("https://content.dropboxapi.com/2/sharing/get_shared_link_file", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "Dropbox-API-Arg": JSON.stringify({ url, path }).replace(/[\u007f-￿]/g, (c) =>
        `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
      ),
    },
  });
  if (!res.ok) throw new SourceError(`Download do Dropbox falhou (${res.status})`);
  return res;
}

// ───────────────────────── Planejamento ─────────────────────────

export type PlannedMedia = SourceEntry & {
  pasta: string;
  tipo: "photo" | "video" | "document";
  ordem: number;
  status: "pending" | "error";
  erro: string | null;
};

/**
 * Define pasta, tipo, ordem (natural por nome, dentro de cada pasta) e marca como erro
 * o que passa do limite de upload do Telegram.
 */
export function planImport(entries: SourceEntry[], pastaPadrao?: string | null): PlannedMedia[] {
  const limit = uploadLimitBytes();
  const pastaOf = (e: SourceEntry) =>
    (e.subpasta || pastaPadrao || "").trim().toLowerCase().replace(/\s+/g, "-");
  const sorted = [...entries].sort(
    (a, b) => naturalCompare(pastaOf(a), pastaOf(b)) || naturalCompare(a.nomeArquivo, b.nomeArquivo),
  );
  const counters = new Map<string, number>();
  return sorted.map((e) => {
    const pasta = pastaOf(e);
    const ordem = (counters.get(pasta) || 0) + 1;
    counters.set(pasta, ordem);
    const tooBig = e.tamanhoBytes > limit;
    return {
      ...e,
      pasta,
      ordem,
      tipo: detectTipo(e.nomeArquivo, e.mimeType, e.tamanhoBytes),
      status: tooBig ? "error" : "pending",
      erro: tooBig
        ? `Arquivo de ${(e.tamanhoBytes / MB).toFixed(1)} MB passa do limite de ${Math.round(limit / MB)} MB da Bot API do Telegram. ` +
          "Comprima/divida o arquivo ou configure um Local Bot API Server (TELEGRAM_LOCAL_API_URL, até 2 GB)."
        : null,
    };
  });
}

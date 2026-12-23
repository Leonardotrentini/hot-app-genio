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

/** Até aqui o painel (Vercel) baixa e envia direto. Vídeo maior vai para o worker (comprimir/dividir). */
export const DIRECT_LIMIT_BYTES = 49 * MB;
/** Tamanho máximo de cada arquivo comprimido/parte. */
export const TARGET_BYTES = 48 * MB;
/** Pasta usada quando nada é informado (mesma regra do upload). */
export const DEFAULT_PASTA = "videos";

export const DRIVE_ACCESS_HELP =
  "Sem acesso ao arquivo do Drive. No Google Drive, compartilhe a pasta como “Qualquer pessoa com o link” " +
  "(Leitor) e, em Configurações do compartilhamento, deixe marcado “Leitores podem baixar, imprimir e copiar”. " +
  "Depois use “Tentar de novo”.";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Espera entre tentativas no Drive (trocável nos testes). */
export const retryTiming = { delaysMs: [1000, 3000], sleep };

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
export const naturalCompare = (a: string, b: string) => collator.compare(a, b);

export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];
export const VIDEO_EXTENSIONS = ["mp4", "mov", "m4v", "webm"];
export const MEDIA_EXTENSIONS = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS];

/** Só aceita arquivo com extensão de foto/vídeo (nunca .zip, nunca sem extensão). */
export function isMediaFileName(nome: string) {
  const m = nome.toLowerCase().match(/\.([a-z0-9]+)$/);
  return Boolean(m && MEDIA_EXTENSIONS.includes(m[1]));
}

export function detectTipo(nome: string, mime: string | null, tamanhoBytes: number): "photo" | "video" | "document" {
  const ext = nome.toLowerCase().split(".").pop() || "";
  const m = (mime || "").toLowerCase();
  const isImage = IMAGE_EXTENSIONS.includes(ext) || /^image\/(jpe?g|png|webp)$/.test(m);
  const isVideo = VIDEO_EXTENSIONS.includes(ext) || m.startsWith("video/");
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

/**
 * GET na API v3 do Drive com até 3 tentativas (403/404/429/5xx podem ser passageiros logo
 * depois de mudar o compartilhamento). Erro final sem chave nem corpo da resposta.
 */
async function driveGet(path: string, params: Record<string, string>, fetchImpl: FetchLike) {
  const auth = await googleAuth(fetchImpl);
  let lastStatus = 0;
  let abusive = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const extra: Record<string, string> = abusive ? { acknowledgeAbuse: "true" } : {};
    const qs = new URLSearchParams({ ...params, ...extra, ...(auth.key ? { key: auth.key } : {}) });
    const res = await fetchImpl(`https://www.googleapis.com/drive/v3/${path}?${qs}`, {
      headers: auth.header ? { authorization: auth.header } : {},
    });
    if (res.ok) return res;
    lastStatus = res.status;
    // arquivo marcado pelo antivírus do Drive: só baixa com acknowledgeAbuse=true
    if (res.status === 403 && params.alt === "media" && !abusive) {
      const body = await res.text().catch(() => "");
      if (/abusive|acknowledgeAbuse/i.test(body)) {
        abusive = true;
        attempt -= 1; // essa não conta como falha
        continue;
      }
    }
    const transient = [403, 404, 429, 500, 502, 503, 504].includes(res.status);
    if (!transient || attempt === 2) break;
    await retryTiming.sleep(retryTiming.delaysMs[Math.min(attempt, retryTiming.delaysMs.length - 1)]);
  }
  if (lastStatus === 404 || lastStatus === 403) throw new SourceError(DRIVE_ACCESS_HELP);
  throw new SourceError(`Google Drive respondeu ${lastStatus}`);
}

type DriveFile = { id: string; name: string; mimeType: string; size?: string };
const FOLDER_MIME = "application/vnd.google-apps.folder";

export async function listDrive(
  url: string,
  fetchImpl: FetchLike = fetch,
  opts: { subpasta?: string | null } = {},
): Promise<SourceEntry[]> {
  const sub = cleanSubpasta(opts.subpasta);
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
    if (f.mimeType !== FOLDER_MIME) {
      if (sub) throw new SourceError("subpasta só vale para link de pasta");
      return [toEntry(f, "")];
    }
    parsed.id = f.id;
  }
  const rootId = sub ? await findDriveSubfolder(parsed.id, sub, fetchImpl) : parsed.id;
  return listDriveFolder(rootId, sub, fetchImpl, toEntry, 0);
}

/** Acha a subpasta (ex.: "vip" ou "vip/extras") pelo nome, sem diferenciar maiúsculas. */
async function findDriveSubfolder(rootId: string, sub: string, fetchImpl: FetchLike) {
  let current = rootId;
  for (const part of sub.split("/")) {
    const res = await driveGet(
      "files",
      {
        q: `'${current}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
        fields: "files(id,name,mimeType)",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      },
      fetchImpl,
    );
    const data = (await res.json()) as { files: DriveFile[] };
    const found = (data.files || []).find((f) => f.name.trim().toLowerCase() === part.trim().toLowerCase());
    if (!found) throw new SourceError(`Subpasta "${part}" não encontrada no link do Drive`);
    current = found.id;
  }
  return current;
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

/** Miniatura que o próprio Drive faz do vídeo, ou null se ele não tem. */
export async function miniaturaDrive(fileId: string, fetchImpl: FetchLike = fetch): Promise<ArrayBuffer | null> {
  const res = await driveGet(`files/${encodeURIComponent(fileId)}`, { fields: "thumbnailLink", supportsAllDrives: "true" }, fetchImpl);
  const { thumbnailLink } = (await res.json()) as { thumbnailLink?: string };
  if (!thumbnailLink || !new URL(thumbnailLink).hostname.endsWith(".googleusercontent.com")) return null;
  const img = await fetchImpl(thumbnailLink.replace(/=s\d+$/, "=s480"), { signal: AbortSignal.timeout(10_000) });
  return img.ok && img.headers.get("content-type")?.startsWith("image/") ? img.arrayBuffer() : null;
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

/** Link de PASTA: formato novo /scl/fo/... e antigo /sh/... (nunca baixar com dl=1: vem um ZIP). */
export function isDropboxFolderLink(url: string) {
  try {
    return /^\/(scl\/fo|sh)\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Link de arquivo único: dl=0 → dl=1 (download direto). Só para links que NÃO são de pasta. */
export function dropboxDirectUrl(url: string) {
  const u = new URL(url);
  u.searchParams.set("dl", "1");
  return u.toString();
}

export const DROPBOX_TOKEN_MISSING =
  "Para importar PASTA do Dropbox configure um token no servidor (DROPBOX_ACCESS_TOKEN, ou DROPBOX_REFRESH_TOKEN + DROPBOX_APP_KEY + DROPBOX_APP_SECRET) " +
  "de um app do Dropbox com os escopos sharing.read e files.content.read.";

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
  if (res.status === 409) {
    const err = (await res.json().catch(() => ({}))) as { error_summary?: string };
    if (String(err.error_summary || "").includes("not_found")) {
      throw new SourceError("Pasta/arquivo não encontrado no link do Dropbox (confira o nome da subpasta)");
    }
    throw new SourceError("Link do Dropbox inválido, expirado ou sem permissão");
  }
  if (res.status === 401) throw new SourceError("Token do Dropbox inválido ou expirado");
  if (res.status === 400) throw new SourceError("O app do Dropbox precisa dos escopos sharing.read e files.content.read");
  if (!res.ok) throw new SourceError(`Dropbox respondeu ${res.status}`);
  return res.json();
}

type DbxEntry = { ".tag": "file" | "folder"; name: string; size?: number };

/** Normaliza "vip", "/vip/", "Vip/Extras" → "vip" / "Vip/Extras" (sem barras nas pontas). */
export function cleanSubpasta(sub?: string | null) {
  return (sub || "").trim().replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
}

export async function listDropbox(
  url: string,
  fetchImpl: FetchLike = fetch,
  opts: { subpasta?: string | null } = {},
): Promise<SourceEntry[]> {
  if (!isDropboxUrl(url)) throw new SourceError("Link do Dropbox não reconhecido");
  const isFolder = isDropboxFolderLink(url);
  const sub = cleanSubpasta(opts.subpasta);
  const token = await dropboxToken(fetchImpl);
  const ref = (path: string) => JSON.stringify({ url, path });

  if (!token) {
    // Sem token: pasta NUNCA (o dl=1 de pasta baixa um ZIP); só link de arquivo de mídia
    if (isFolder || sub) throw new SourceError(DROPBOX_TOKEN_MISSING);
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    if (!isMediaFileName(name)) {
      throw new SourceError(`"${name || "arquivo"}" não é foto nem vídeo (aceito: ${MEDIA_EXTENSIONS.join(", ")})`);
    }
    const head = await fetchImpl(dropboxDirectUrl(url), { method: "HEAD", redirect: "follow" });
    if (!head.ok) throw new SourceError("Não consegui acessar o link do Dropbox");
    const type = head.headers.get("content-type") || "";
    if (/zip|text\/html/.test(type)) throw new SourceError(DROPBOX_TOKEN_MISSING);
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

  if (!isFolder) {
    const meta = (await dropboxRpc("sharing/get_shared_link_metadata", { url }, token, fetchImpl)) as DbxEntry;
    if (meta[".tag"] === "file") {
      if (sub) throw new SourceError("subpasta só vale para link de pasta");
      return [{ source: "dropbox", sourceRef: ref(""), nomeArquivo: meta.name, subpasta: "", tamanhoBytes: meta.size || 0, mimeType: null }];
    }
  }

  const out: SourceEntry[] = [];
  async function walk(path: string, subpasta: string, depth: number) {
    if (depth > 5) return;
    let data = (await dropboxRpc(
      "files/list_folder",
      { path, shared_link: { url }, recursive: false },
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
  await walk(sub ? `/${sub}` : "", sub, 0);
  return out;
}

export async function downloadDropbox(sourceRef: string, fetchImpl: FetchLike = fetch) {
  const { url, path } = JSON.parse(sourceRef) as { url: string; path: string };
  const token = await dropboxToken(fetchImpl);
  if (!path) {
    // link de arquivo único
    if (isDropboxFolderLink(url)) throw new SourceError("Link de pasta não pode ser baixado direto (viraria ZIP)");
    const res = await fetchImpl(dropboxDirectUrl(url), { redirect: "follow" });
    if (!res.ok) throw new SourceError(`Download do Dropbox falhou (${res.status})`);
    return res;
  }
  if (!token) throw new SourceError(DROPBOX_TOKEN_MISSING);
  const res = await fetchImpl("https://content.dropboxapi.com/2/sharing/get_shared_link_file", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "Dropbox-API-Arg": JSON.stringify({ url, path }).replace(/[\u007f-\uffff]/g, (c) =>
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
  /** compress = vídeo grande, vai para o worker (comprimir/dividir) */
  status: "pending" | "compress" | "error";
  erro: string | null;
};

/** Normaliza o nome da pasta (minúsculas, espaços viram hífen). */
export function normalizePasta(p?: string | null) {
  return (p || "").trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * Define pasta, tipo, ordem (natural por nome, dentro de cada pasta) e marca como erro
 * o que passa do limite de upload do Telegram.
 */
/** Separa o que é foto/vídeo do resto (zip, pdf, sem extensão...), que é ignorado. */
export function splitMedia(entries: SourceEntry[]) {
  const media = entries.filter((e) => isMediaFileName(e.nomeArquivo));
  const ignorados = entries.filter((e) => !isMediaFileName(e.nomeArquivo)).map((e) => e.nomeArquivo);
  return { media, ignorados };
}

/** Só planeja fotos/vídeos; qualquer outro arquivo é descartado aqui também. */
export function planImport(
  allEntries: SourceEntry[],
  pastaPadrao?: string | null,
  /** maior "ordem" já existente em cada pasta: os novos continuam depois dele */
  ordemInicial: Map<string, number> = new Map(),
): PlannedMedia[] {
  const entries = allEntries.filter((e) => isMediaFileName(e.nomeArquivo));
  const pastaOf = (e: SourceEntry) => normalizePasta(e.subpasta || pastaPadrao || DEFAULT_PASTA) || DEFAULT_PASTA;
  const sorted = [...entries].sort(
    (a, b) => naturalCompare(pastaOf(a), pastaOf(b)) || naturalCompare(a.nomeArquivo, b.nomeArquivo),
  );
  const counters = new Map(ordemInicial);
  return sorted.map((e) => {
    const pasta = pastaOf(e);
    const ordem = (counters.get(pasta) || 0) + 1;
    counters.set(pasta, ordem);
    const tipo = detectTipo(e.nomeArquivo, e.mimeType, e.tamanhoBytes);
    const big = e.tamanhoBytes > DIRECT_LIMIT_BYTES;
    // vídeo grande → worker comprime (ou divide); foto/documento grande não tem como reduzir aqui
    const status = !big ? "pending" : tipo === "video" ? "compress" : "error";
    return {
      ...e,
      pasta,
      ordem,
      tipo,
      status,
      erro:
        status === "error"
          ? `Arquivo de ${(e.tamanhoBytes / MB).toFixed(1)} MB passa do limite de 50 MB da Bot API do Telegram ` +
            "(só vídeos são comprimidos automaticamente)."
          : null,
    };
  });
}

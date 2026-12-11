const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function requireProductionSecret(name: string, value: string | undefined, minLen = 24) {
  const v = (value || "").trim();
  if (process.env.NODE_ENV === "production") {
    if (!v || v.length < minLen) {
      throw new Error(`${name} obrigatório em produção (mín. ${minLen} chars)`);
    }
    const weak = ["dev-secret", "dev-secret-change-me-in-production-32chars", "local-cron-secret"];
    if (weak.some((w) => v === w || v.includes("change-me"))) {
      throw new Error(`${name} inseguro para produção`);
    }
  }
  return v;
}

export function escapeHtml(input: string) {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function assertLoginRateLimit(key: string, max = 8, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const cur = loginAttempts.get(key);
  if (!cur || cur.resetAt < now) {
    loginAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  cur.count += 1;
  if (cur.count > max) {
    const err = new Error("Muitas tentativas. Aguarde alguns minutos.");
    (err as Error & { status: number }).status = 429;
    throw err;
  }
}

export function clearLoginRateLimit(key: string) {
  loginAttempts.delete(key);
}

export function isPrivateHostname(hostname: string) {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function assertSafeExternalUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("URL inválida");
  }
  if (u.protocol !== "https:") throw new Error("URL externa deve ser HTTPS");
  if (isPrivateHostname(u.hostname)) throw new Error("URL externa bloqueada");
  return u.toString();
}

/** Interpreta datetime-local do painel como America/Sao_Paulo (-03). */
export function parseBrazilLocalDateTime(value: string) {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return new Date(value);
  const [, y, mo, d, h, mi, s] = m;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s || "00"}-03:00`);
}

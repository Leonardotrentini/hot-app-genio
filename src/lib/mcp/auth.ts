/**
 * Chaves do MCP (todas com acesso total):
 * - MCP_API_KEY: chave principal.
 * - MCP_API_KEYS: uma chave por pessoa, "nome:chave" separados por vírgula (ex.: "maria:abc...,joao:def...").
 *   Para tirar o acesso de alguém, apague só o par dela e publique de novo.
 * Chaves com menos de 24 caracteres são ignoradas.
 */
import { createHash, timingSafeEqual } from "node:crypto";

const MIN_LENGTH = 24;

const digest = (s: string) => createHash("sha256").update(s).digest();

function configuredKeys() {
  const keys = [{ nome: "principal", chave: (process.env.MCP_API_KEY || "").trim() }];
  for (const par of (process.env.MCP_API_KEYS || "").split(",")) {
    const i = par.indexOf(":");
    if (i < 0) continue;
    const nome = par.slice(0, i).trim();
    if (nome) keys.push({ nome, chave: par.slice(i + 1).trim() });
  }
  return keys.filter((k) => k.chave.length >= MIN_LENGTH);
}

/** Nome de quem está chamando, ou null se a chave não for válida. */
export function mcpCaller(req: Request): string | null {
  const header = req.headers.get("authorization") || "";
  const given =
    (header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "") ||
    new URL(req.url).searchParams.get("key") ||
    "";
  if (!given) return null;
  const hash = digest(given);
  return configuredKeys().find((k) => timingSafeEqual(digest(k.chave), hash))?.nome ?? null;
}

/**
 * Limite de envio do Telegram: ~30 msg/s no total e 1 msg/s por chat.
 * Controle em memória por instância (suficiente para o cron/webhook, que processam em série).
 */
const GLOBAL_GAP_MS = 35; // ~28 msg/s
const PER_CHAT_GAP_MS = 1050;

let nextGlobal = 0;
const nextPerChat = new Map<string, number>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function throttleSend(chatId: number | string) {
  const key = String(chatId);
  const now = Date.now();
  const at = Math.max(now, nextGlobal, nextPerChat.get(key) || 0);
  nextGlobal = at + GLOBAL_GAP_MS;
  nextPerChat.set(key, at + PER_CHAT_GAP_MS);
  if (nextPerChat.size > 5000) {
    for (const [k, v] of nextPerChat) if (v < now) nextPerChat.delete(k);
  }
  if (at > now) await sleep(at - now);
}

/** 403 = o usuário bloqueou o bot (ou nunca iniciou conversa). */
export function isBlockedError(e: unknown) {
  const err = e as { error_code?: number; description?: string };
  return err?.error_code === 403;
}

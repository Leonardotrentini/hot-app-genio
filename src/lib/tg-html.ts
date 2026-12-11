/**
 * Helpers para o HTML do Telegram (parse_mode "HTML") usado nos posts de canal.
 * Funciona no browser e no servidor (sem dependências).
 */

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Link "camuflado": no canal aparece só o texto, sem @username nem "bot".
 * Ex.: <a href="https://t.me/thayna_vip_bot?start=previas">Minha Rosinha 🔥</a>
 */
export function hiddenBotLinkHtml(username: string, text: string, startPayload = "previas") {
  const u = username.replace(/^@/, "").trim();
  const payload = startPayload.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  const href = `https://t.me/${u}${payload ? `?start=${payload}` : ""}`;
  const label = escapeHtml(text.trim() || "Clique aqui 🔥");
  return `<a href="${href}">${label}</a>`;
}

const SIMPLE_TAGS = ["b", "strong", "i", "em", "u", "ins", "s", "strike", "del", "code", "pre"];

/**
 * Converte o texto do post (HTML do Telegram) em HTML seguro para pré-visualizar no painel.
 * Tudo é escapado; só as tags que o Telegram aceita voltam a ser tags.
 */
export function telegramHtmlPreview(message: string) {
  let out = escapeHtml(message);
  for (const tag of SIMPLE_TAGS) {
    out = out.replace(new RegExp(`&lt;(/?)${tag}&gt;`, "gi"), `<$1${tag}>`);
  }
  out = out.replace(
    /&lt;a href=&quot;(https?:\/\/[^&"<>\s]+)&quot;&gt;([\s\S]*?)&lt;\/a&gt;/gi,
    (_m, href: string, label: string) =>
      `<a href="${href}" target="_blank" rel="noreferrer" class="text-sky-400 hover:underline">${label}</a>`,
  );
  return out.replace(/\n/g, "<br/>");
}

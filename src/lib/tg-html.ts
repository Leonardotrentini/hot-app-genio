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

/**
 * Coloca o link camuflado no texto do post. Com um trecho selecionado, o próprio trecho vira o link.
 * Sem seleção, o link vai no FINAL, numa linha própria depois do texto (nunca colado no meio).
 */
export function placeHiddenLink(message: string, html: string, sel?: { start: number; end: number }) {
  if (sel && sel.end > sel.start) {
    const next = message.slice(0, sel.start) + html + message.slice(sel.end);
    return { message: next, cursor: sel.start + html.length };
  }
  const body = message.replace(/\s+$/, "");
  const next = body ? `${body}\n\n${html}` : html;
  return { message: next, cursor: next.length };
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

/**
 * Troca o bot dos links do texto: links t.me para bots (username terminado em "bot") e menções @bot
 * passam a apontar para `username`. O texto do link e o ?start=... ficam iguais. Links de canal
 * (t.me/+convite, t.me/canal) não mudam. Devolve o texto novo e quantos trechos mudaram.
 */
export function retargetBotLinks(message: string, username: string) {
  const u = username.replace(/^@/, "").trim();
  if (!u) return { message, trocados: 0 };
  let trocados = 0;
  let out = message.replace(/(https?:\/\/t\.me\/)([A-Za-z0-9_]{4,32}bot)(?=[?"'&\s<\/]|$)/gi, (m, base: string, atual: string) => {
    if (atual.toLowerCase() === u.toLowerCase()) return m;
    trocados += 1;
    return `${base}${u}`;
  });
  out = out.replace(/(^|[^\w/@.])@([A-Za-z0-9_]{4,32}bot)\b/gi, (m, antes: string, atual: string) => {
    if (atual.toLowerCase() === u.toLowerCase()) return m;
    trocados += 1;
    return `${antes}@${u}`;
  });
  return { message: out, trocados };
}

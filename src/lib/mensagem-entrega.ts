/** Mensagens enviadas depois do pagamento. */
import type { Api } from "grammy";

export const escaparHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Texto da entrega com os links de acesso. A mensagem personalizada NUNCA substitui os links:
 * se ela não traz nenhum deles, eles vão no final. Sem mensagem, usa o texto padrão.
 */
export function mensagemComLinks(personalizada: string | null | undefined, padrao: string, links: { titulo: string; url: string }[]) {
  const texto = personalizada?.trim() || padrao;
  const faltam = links.filter((l) => !texto.includes(l.url));
  return [texto, ...faltam.map((l) => `• <b>${escaparHtml(l.titulo)}</b>\n${l.url}`)].join("\n\n");
}

/** O Telegram recusou a formatação (ex.: "<3" no texto)? */
export const erroDeHtml = (e: unknown) => /can't parse entities/i.test(e instanceof Error ? e.message : String(e));

/** Envia em HTML; se a formatação for inválida, manda como texto puro para o cliente não ficar sem a entrega. */
export async function enviarEntrega(api: Pick<Api, "sendMessage">, chatId: number, texto: string) {
  try {
    await api.sendMessage(chatId, texto, { parse_mode: "HTML" });
  } catch (e) {
    if (!erroDeHtml(e)) throw e;
    await api.sendMessage(chatId, texto.replace(/<\/?(b|i|u|s)>/g, ""));
  }
}

/** Botões das mensagens de PIX. "Copiar" copia o código na hora, sem mandar outra mensagem. */
import { InlineKeyboard } from "grammy";

/** Limite do Telegram para o texto de um botão que copia. */
const MAX_COPIA = 256;

/** O código cabe no botão que copia? (se não couber, o botão manda o código numa mensagem, como antes) */
export const copiaNoBotao = (codigo: string | null | undefined): codigo is string => Boolean(codigo) && codigo!.length <= MAX_COPIA;

export function botoesPix(order: { id: string; pixCopyPaste: string | null }, textos: { copiar: string; verificar: string }) {
  const kb = new InlineKeyboard();
  if (copiaNoBotao(order.pixCopyPaste)) kb.copyText(textos.copiar, order.pixCopyPaste);
  else kb.text(textos.copiar, `copypix:${order.id}`);
  return kb.row().text(textos.verificar, `verify:${order.id}`);
}

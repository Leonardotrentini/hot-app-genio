/**
 * Botões de URL (inline keyboard) dos posts de canal.
 * ChannelPost.botoesJson: null = usa os botões padrão do canal; "[]" = sem botões; lista = botões próprios.
 */
import { z } from "zod";
import { tagPostLinks } from "./events";

export const MAX_BOTOES = 8;

export const botaoUrlSchema = z.object({
  texto: z.string().trim().min(1, "texto do botão vazio").max(64, "texto do botão passa de 64 caracteres"),
  url: z
    .string()
    .trim()
    .url("URL inválida")
    .refine((u) => /^(https:\/\/|tg:\/\/)/i.test(u), "URL do botão precisa começar com https:// ou tg://"),
});
export type BotaoUrl = z.infer<typeof botaoUrlSchema>;

export const botoesSchema = z.array(botaoUrlSchema).max(MAX_BOTOES, `no máximo ${MAX_BOTOES} botões`);

export const DESC_BOTOES =
  'Botões de URL abaixo do post, um por linha: [{texto:"🔥 Ver sem censura no VIP", url:"https://t.me/bot"}] (até 8; texto até 64). ' +
  "Links t.me com ?start= ganham o código do post (rastreamento). Álbum: os botões vão numa mensagem logo depois.";

export function parseBotoes(json: string | null | undefined): BotaoUrl[] {
  if (!json) return [];
  try {
    const r = botoesSchema.safeParse(JSON.parse(json));
    return r.success ? r.data : [];
  } catch {
    return [];
  }
}

/** JSON para gravar no post: undefined = não mexe; null = usa o padrão do canal; [] = sem botões. */
export function botoesParaGravar(botoes: BotaoUrl[] | null | undefined) {
  if (botoes === undefined) return undefined;
  return botoes === null ? null : JSON.stringify(botoes);
}

/** Botões que o post usa de fato: os próprios ou, sem eles (null), os padrão do canal. */
export function botoesEfetivos(post: { botoesJson: string | null }, canal: { botoesPadraoJson?: string | null }) {
  if (post.botoesJson !== null && post.botoesJson !== undefined) return parseBotoes(post.botoesJson);
  return parseBotoes(canal.botoesPadraoJson);
}

/** Visão para MCP/painel. */
export function botoesView(post: { botoesJson: string | null }, canal?: { botoesPadraoJson?: string | null }) {
  const usaPadrao = post.botoesJson === null || post.botoesJson === undefined;
  return {
    botoes: usaPadrao ? null : parseBotoes(post.botoesJson),
    usaBotoesPadraoDoCanal: usaPadrao,
    ...(canal ? { botoesQueSaem: botoesEfetivos(post, canal) } : {}),
  };
}

/** inline_keyboard do Telegram (um botão por linha), com o código do post nos links t.me?start=. */
export function tecladoDoPost(botoes: BotaoUrl[], postId: string) {
  if (!botoes.length) return undefined;
  return {
    inline_keyboard: botoes.map((b) => [{ text: b.texto, url: tagPostLinks(b.url, postId) }]),
  };
}

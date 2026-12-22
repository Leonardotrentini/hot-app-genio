/**
 * Como um post de canal chega no Telegram: quais mensagens saem, o que vai em cada uma e onde ficam os botões.
 * Segue as regras de envio de publishChannelPost (channel-posts.ts) e sendLibraryMedia (media/send.ts).
 * Sem dependências do servidor: a prévia do painel usa no navegador.
 */
import { ensureBotStartMention } from "./tg-html";

export type MidiaPrevia = {
  /** mídia da Biblioteca */
  id?: string;
  /** mídia por link (upload da Cadência ou URL colada) */
  url?: string;
  tipo: "photo" | "video" | "document" | "indisponivel";
  nome: string;
};
export type BolhaPrevia = { midias: MidiaPrevia[]; texto: string; botoes: { texto: string; url: string }[] };

const LEGENDA_MAX = 1024;
const TEXTO_MAX = 4096;

/** Tamanho que o Telegram conta: sem as tags e com cada entidade (&amp;) valendo 1. */
export function tamanhoVisivel(html: string) {
  return html.replace(/<[^>]+>/g, "").replace(/&(?:lt|gt|amp|quot|#\d+);/g, "x").length;
}

export function montarPrevia(p: {
  texto: string;
  midias: MidiaPrevia[];
  botoes: { texto: string; url: string }[];
  textoBotoesAlbum?: string;
  /** bot que posta: @bot no texto vira link, como no envio */
  botUsername?: string | null;
}): { bolhas: BolhaPrevia[]; aviso: string | null } {
  const texto = ensureBotStartMention(p.texto, p.botUsername);
  const { midias, botoes } = p;
  const temTexto = Boolean(texto.trim());
  if (!temTexto && !midias.length) return { bolhas: [], aviso: null };

  const longo = tamanhoVisivel(texto) > TEXTO_MAX ? `O texto passa de ${TEXTO_MAX} caracteres: o Telegram não aceita.` : null;
  if (!midias.length) return { bolhas: [{ midias: [], texto, botoes }], aviso: longo };

  // mídia por link sai sempre com o texto na legenda
  if (midias.length === 1 && midias[0].url) {
    const aviso = tamanhoVisivel(texto) > LEGENDA_MAX ? `Com mídia, o texto pode ter até ${LEGENDA_MAX} caracteres: o Telegram não aceita este.` : null;
    return { bolhas: [{ midias, texto, botoes }], aviso };
  }

  const cabe = texto.length <= LEGENDA_MAX;
  if (midias.length === 1 && cabe) return { bolhas: [{ midias, texto, botoes }], aviso: null };

  const bolhas: BolhaPrevia[] = [{ midias, texto: cabe ? texto : "", botoes: [] }];
  if (!cabe || botoes.length) bolhas.push({ midias: [], texto: cabe ? p.textoBotoesAlbum || "👇" : texto, botoes });
  return { bolhas, aviso: longo };
}

/** Botões e efeito das mensagens do bot. Sem dependências de servidor: o painel também usa. */

export type Botao =
  | { tipo: "mostrar_planos"; texto?: string }
  | { tipo: "url"; texto: string; url: string }
  | { tipo: "plano"; planId: string; texto?: string }
  /** sem stepId = a próxima etapa da sequência daquela pessoa */
  | { tipo: "etapa"; stepId?: string | null; texto?: string };

/** Texto acima dos planos quando a etapa não define o seu. */
export const TEXTO_PLANOS_PADRAO = "Escolha um plano:";

export const textoPlanosPadrao = (desconto = 0) => (desconto ? `🔥 ${desconto}% de desconto só pra você:` : TEXTO_PLANOS_PADRAO);

/** Desconto nos planos de uma etapa: só para quem está com o acesso vencendo ou vencido. */
export const MAX_DESCONTO = 90;
export const gatilhoComDesconto = (gatilho: string) => gatilho === "vencendo" || gatilho === "vencido";
export const limitarDesconto = (v: unknown) => Math.min(MAX_DESCONTO, Math.max(0, Math.round(Number(v) || 0)));
export const descontoDaEtapa = (s: { gatilho: string; descontoPct?: number | null }) => (gatilhoComDesconto(s.gatilho) ? limitarDesconto(s.descontoPct) : 0);
/** Mesma conta do PIX (createAndSendPix). */
export const comDesconto = (cents: number, pct: number) => (pct ? Math.round(cents * (1 - pct / 100)) : cents);

export const MAX_BOTOES = 8;
export const MAX_TEXTO_BOTAO = 64;

type Plano = { id: string; name: string; priceCents: number };

const preco = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Texto que aparece no botão. Em branco, o de plano usa nome e preço atuais. */
export function rotuloBotao(b: Botao, planos: Plano[] = []): string {
  if (b.texto?.trim()) return b.texto.trim();
  if (b.tipo === "mostrar_planos") return "Ver planos";
  if (b.tipo === "etapa") return "Continuar";
  if (b.tipo === "url") return "Abrir";
  const p = planos.find((x) => x.id === b.planId);
  return p ? `${p.name} — ${preco(p.priceCents)}`.slice(0, MAX_TEXTO_BOTAO) : "Quero esse";
}

/** O que falta preencher, ou null se está completo. */
export function problemaDoBotao(b: Botao): string | null {
  if (b.tipo === "url" && !b.texto.trim()) return "Escreva o texto do botão de link.";
  if (b.tipo === "url" && !/^(https?|tg):\/\/\S+$/i.test(b.url)) return `Botão “${b.texto}”: coloque um link começando com https://`;
  if (b.tipo === "plano" && !b.planId) return "Escolha o plano do botão.";
  return null;
}

/** Botões do /start: a lista própria ou, se nunca foi editada, o botão único antigo (cta*). */
export function botoesDoStart(bot: {
  startBotoesJson?: string | null;
  ctaEnabled: boolean;
  ctaText: string | null;
  ctaUrl?: string | null;
}): Botao[] {
  if (bot.startBotoesJson) {
    try {
      const l = JSON.parse(bot.startBotoesJson);
      if (Array.isArray(l)) return l;
    } catch {
      // valor inválido: usa o botão antigo
    }
  }
  if (!bot.ctaEnabled) return [];
  if (bot.ctaUrl) return [{ tipo: "url", texto: bot.ctaText || "Abrir", url: bot.ctaUrl }];
  return [{ tipo: "mostrar_planos", texto: bot.ctaText || "Ver planos" }];
}

/** Animação de tela cheia quando a mensagem chega (message_effect_id, só em conversa privada). */
export const EFEITOS = {
  fogo: { emoji: "🔥", nome: "Fogo", telegramId: "5104841245755180586" },
  coracao: { emoji: "❤️", nome: "Coração", telegramId: "5159385139981059251" },
  festa: { emoji: "🎉", nome: "Festa", telegramId: "5046509860389126442" },
  curtir: { emoji: "👍", nome: "Curtir", telegramId: "5107584321108051014" },
} as const;
export type Efeito = keyof typeof EFEITOS;
export const EFEITO_IDS = Object.keys(EFEITOS) as [Efeito, ...Efeito[]];
export const efeitoDe = (id?: string | null) => (id && id in EFEITOS ? EFEITOS[id as Efeito] : null);

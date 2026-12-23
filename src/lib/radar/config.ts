/**
 * RADAR: valores aceitos, pesos e faixas do score. Para calibrar o score, mude só este arquivo.
 * Sem banco e sem segredo: o navegador também usa.
 */

export const OBJETIVOS = ["MODELAR_OFERTA", "PARCERIA"] as const;
export type Objetivo = (typeof OBJETIVOS)[number];
export const OBJETIVO_LABEL: Record<Objetivo, string> = { MODELAR_OFERTA: "Modelar oferta", PARCERIA: "Parceria" };

export const STATUS = ["ACHADA", "ANALISANDO", "MODELAR_ABORDAR", "TESTANDO", "ARQUIVADA"] as const;
export type Status = (typeof STATUS)[number];
export const STATUS_LABEL: Record<Status, string> = {
  ACHADA: "Achada",
  ANALISANDO: "Analisando",
  MODELAR_ABORDAR: "Modelar / abordar",
  TESTANDO: "Testando",
  ARQUIVADA: "Arquivada",
};

export const TIPOS_LINK = [
  "INSTAGRAM",
  "TIKTOK",
  "X",
  "OUTRA_REDE",
  "LP",
  "CANAL_TELEGRAM",
  "BOT",
  "PAGINA_ANUNCIOS",
  "CHECKOUT",
  "OUTRO",
] as const;
export type TipoLink = (typeof TIPOS_LINK)[number];
export const TIPO_LINK_LABEL: Record<TipoLink, string> = {
  INSTAGRAM: "Instagram",
  TIKTOK: "TikTok",
  X: "X",
  OUTRA_REDE: "Outra rede",
  LP: "Página (LP)",
  CANAL_TELEGRAM: "Canal do Telegram",
  BOT: "Bot",
  PAGINA_ANUNCIOS: "Página de anúncios",
  CHECKOUT: "Checkout",
  OUTRO: "Outro",
};

export const REDES = ["INSTAGRAM", "TIKTOK", "X", "OUTRA_REDE"] as const;
export type Rede = (typeof REDES)[number];

export const RESPOSTAS = ["SIM", "NAO", "NAO_VERIFICADO"] as const;
export type Resposta = (typeof RESPOSTAS)[number];
export const RESPOSTA_LABEL: Record<Resposta, string> = { SIM: "Sim", NAO: "Não", NAO_VERIFICADO: "Não verificado" };

export const CONFIRMACAO = "Perfil público, de pessoa adulta, sem sinal de conteúdo vazado";
export const AVISO_DADOS =
  "Só dados públicos e comerciais. Não registre nome civil, endereço, cidade, família nem telefone pessoal.";
export const PERGUNTA_TESTE = "O que vamos testar a partir disso?";
export const MAX_PRINTS = 20;

/** Itens do checklist do funil e quanto cada um vale na nota de Oferta. */
export const CHECKLIST = {
  temLp: { label: "LP", peso: 15 },
  temBotCheckout: { label: "Bot ou checkout", peso: 25 },
  temPrevias: { label: "Canal de prévias", peso: 10 },
  temDoisPlanos: { label: "2 ou mais planos", peso: 15 },
  temOrderBump: { label: "Order bump", peso: 10 },
  temDownsell: { label: "Downsell", peso: 10 },
  temRecuperacaoPix: { label: "Recuperação de Pix", peso: 15 },
} as const;
export type ItemChecklist = keyof typeof CHECKLIST;
export const ITENS_CHECKLIST = Object.keys(CHECKLIST) as ItemChecklist[];

export const CRITERIOS = ["crescimento", "engajamento", "canal", "oferta", "escala"] as const;
export type Criterio = (typeof CRITERIOS)[number];
export const CRITERIO_LABEL: Record<Criterio, string> = {
  crescimento: "Crescimento",
  engajamento: "Engajamento",
  canal: "Canal",
  oferta: "Oferta",
  escala: "Escala",
};

export const PESOS: Record<Objetivo, Record<Criterio, number>> = {
  MODELAR_OFERTA: { crescimento: 25, engajamento: 20, canal: 20, oferta: 20, escala: 15 },
  PARCERIA: { crescimento: 25, engajamento: 30, canal: 15, oferta: 20, escala: 10 },
};
/** Nestes objetivos a nota de Oferta vira 100 - nota: funil fraco com audiência boa é oportunidade. */
export const OFERTA_INVERTIDA: Record<Objetivo, boolean> = { MODELAR_OFERTA: false, PARCERIA: true };

/** [valor, nota]: entre dois pontos a nota é proporcional; fora deles fica na da ponta. */
export type Curva = readonly (readonly [number, number])[];
export const CURVAS = {
  /** variação % em 30 dias; queda vale NOTA_QUEDA */
  crescimento: [[0, 20], [5, 50], [15, 80], [30, 100]],
  /** (curtidas + comentários) / seguidores, em % */
  engajamentoSeguidores: [[0, 0], [1, 30], [3, 60], [6, 85], [10, 100]],
  /** TikTok: (curtidas + comentários) / views, em % */
  engajamentoViews: [[0, 0], [3, 30], [6, 60], [10, 85], [15, 100]],
  canalMembros: [[100, 0], [1_000, 40], [10_000, 75], [50_000, 100]],
  /** views por post / membros, em % */
  canalViews: [[5, 0], [10, 30], [25, 60], [50, 100]],
  anunciosAtivos: [[0, 0], [1, 25], [5, 60], [15, 100]],
  anuncioDias: [[0, 0], [7, 30], [30, 70], [60, 100]],
  postsSemana: [[0, 0], [3, 50], [7, 100]],
} satisfies Record<string, Curva>;
export const NOTA_QUEDA = 0;

export const PESOS_CANAL = { tamanho: 50, views: 50 };
export const PESOS_ESCALA = { anuncios: 40, dias: 40, posts: 20 };

/** Crescimento: distância mínima entre as medições e o período de referência, em dias. */
export const CRESCIMENTO_MIN_DIAS = 7;
export const CRESCIMENTO_DIAS = 30;

/** Confiança abaixo disto (em %) mostra "provisório". */
export const CONFIANCA_MINIMA = 50;

export const FAIXAS = [
  { id: "prioridade", min: 75, label: "Prioridade" },
  { id: "observar", min: 50, label: "Observar" },
  { id: "arquivar", min: 0, label: "Sugestão: arquivar" },
] as const;
export type FaixaId = (typeof FAIXAS)[number]["id"];

export const FAIXAS_PRECO = [
  { id: "ate20", label: "Até R$ 20", min: 0, max: 2000 },
  { id: "20a50", label: "R$ 20 a R$ 50", min: 2000, max: 5000 },
  { id: "50a100", label: "R$ 50 a R$ 100", min: 5000, max: 10000 },
  { id: "mais100", label: "Acima de R$ 100", min: 10000, max: Infinity },
] as const;
export type FaixaPrecoId = (typeof FAIXAS_PRECO)[number]["id"];

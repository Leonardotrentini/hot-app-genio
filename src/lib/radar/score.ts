/**
 * Lead score do RADAR (0 a 100). Função pura: recebe os dados e devolve as notas com o motivo.
 * Dado que falta nunca vira zero: o peso dele vai para o que existe, e a confiança cai.
 */
import {
  CHECKLIST,
  CONFIANCA_MINIMA,
  CRESCIMENTO_DIAS,
  CRESCIMENTO_MIN_DIAS,
  CRITERIOS,
  CURVAS,
  FAIXAS,
  ITENS_CHECKLIST,
  NOTA_QUEDA,
  OBJETIVOS,
  OFERTA_INVERTIDA,
  PESOS,
  PESOS_CANAL,
  PESOS_ESCALA,
  REDES,
  TIPO_LINK_LABEL,
  type Criterio,
  type Curva,
  type FaixaId,
  type ItemChecklist,
  type Objetivo,
  type Rede,
} from "./config";

export type RedeMedida = {
  rede: Rede;
  seguidores: number | null;
  curtidas: number | null;
  comentarios: number | null;
  views: number | null;
  postsSemana: number | null;
};

export type Medicao = {
  medidoEm: Date | string;
  redes: RedeMedida[];
  canalMembros: number | null;
  canalViews: number | null;
  anunciosAtivos: number | null;
  anuncioDiasNoAr: number | null;
  desconsideradaEm?: Date | string | null;
};

export type Checklist = Record<ItemChecklist, string>;

/** nota null = sem dado; cobertura = parte do critério (0 a 1) que tem dado. */
export type NotaCriterio = { nota: number | null; cobertura: number; motivo: string };
export type Score = {
  objetivo: Objetivo;
  /** null = sem score (nenhum dado) */
  score: number | null;
  confianca: number;
  provisorio: boolean;
  faixa: FaixaId | null;
  criterios: (NotaCriterio & { criterio: Criterio; peso: number })[];
};
export type Tendencia = { variacao30d: number; origem: string; dias: number };

const DIA = 86_400_000;
const num = (n: number, casas = 1) => n.toLocaleString("pt-BR", { maximumFractionDigits: casas });
const arredondar = (n: number) => Math.round(n * 10) / 10;

export function interpolar(valor: number, curva: Curva) {
  if (valor <= curva[0][0]) return curva[0][1];
  for (let i = 1; i < curva.length; i++) {
    const [x1, y1] = curva[i];
    if (valor > x1) continue;
    const [x0, y0] = curva[i - 1];
    return y0 + ((valor - x0) / (x1 - x0)) * (y1 - y0);
  }
  return curva[curva.length - 1][1];
}

/** Média pelos pesos só do que tem nota; cobertura = peso com dado / peso total. */
function ponderar(partes: { peso: number; nota: number | null }[]) {
  const total = partes.reduce((s, p) => s + p.peso, 0);
  const com = partes.filter((p) => p.nota != null);
  const peso = com.reduce((s, p) => s + p.peso, 0);
  if (!peso) return { nota: null, cobertura: 0 };
  return { nota: com.reduce((s, p) => s + p.peso * p.nota!, 0) / peso, cobertura: peso / total };
}

/** Medições que valem, da mais antiga para a mais nova. */
export function validas<T extends Medicao>(medicoes: T[]): T[] {
  return medicoes
    .filter((m) => !m.desconsideradaEm)
    .sort((a, b) => new Date(a.medidoEm).getTime() - new Date(b.medidoEm).getTime());
}

/** Último valor conhecido: campo vazio na medição mais nova não apaga o anterior. */
export function ultimo<T>(ordenadas: Medicao[], ler: (m: Medicao) => T | null | undefined): { valor: T; medicao: Medicao } | null {
  for (let i = ordenadas.length - 1; i >= 0; i--) {
    const valor = ler(ordenadas[i]);
    if (valor != null) return { valor, medicao: ordenadas[i] };
  }
  return null;
}

const daRede = (m: Medicao, rede: Rede) => m.redes.find((r) => r.rede === rede);

/** Maior variação entre seguidores (rede a rede) e membros, normalizada para 30 dias. */
export function tendencia(medicoes: Medicao[]): Tendencia | null {
  const ms = validas(medicoes);
  const series = [
    ...REDES.map((r) => ({ origem: `seguidores no ${TIPO_LINK_LABEL[r]}`, ler: (m: Medicao) => daRede(m, r)?.seguidores })),
    { origem: "membros do canal", ler: (m: Medicao) => m.canalMembros },
  ];
  let melhor: Tendencia | null = null;
  for (const { origem, ler } of series) {
    const pontos = ms.flatMap((m) => {
      const v = ler(m);
      return v == null ? [] : [{ t: new Date(m.medidoEm).getTime() / DIA, v }];
    });
    const atual = pontos.at(-1);
    if (!atual) continue;
    // compara com a medição mais próxima de 30 dias antes, com no mínimo 7 de distância
    const base = pontos
      .filter((p) => atual.t - p.t >= CRESCIMENTO_MIN_DIAS && p.v > 0)
      .sort((a, b) => Math.abs(atual.t - a.t - CRESCIMENTO_DIAS) - Math.abs(atual.t - b.t - CRESCIMENTO_DIAS))[0];
    if (!base) continue;
    const dias = atual.t - base.t;
    const variacao30d = ((atual.v - base.v) / base.v) * 100 * (CRESCIMENTO_DIAS / dias);
    if (!melhor || variacao30d > melhor.variacao30d) melhor = { variacao30d, origem, dias: Math.round(dias) };
  }
  return melhor;
}

function crescimento(ms: Medicao[]): NotaCriterio {
  const t = tendencia(ms);
  if (!t) return { nota: null, cobertura: 0, motivo: `Precisa de 2 medições com ${CRESCIMENTO_MIN_DIAS} dias ou mais entre elas` };
  const nota = t.variacao30d < 0 ? NOTA_QUEDA : interpolar(t.variacao30d, CURVAS.crescimento);
  return {
    nota,
    cobertura: 1,
    motivo: `${t.variacao30d > 0 ? "+" : ""}${num(t.variacao30d)}% em 30 dias (${t.origem}, medido em ${t.dias} dias)`,
  };
}

function engajamento(ms: Medicao[]): NotaCriterio {
  let melhor: NotaCriterio | null = null;
  for (const rede of REDES) {
    const porViews = rede === "TIKTOK";
    const u = ultimo(ms, (m) => {
      const r = daRede(m, rede);
      const base = porViews ? r?.views : r?.seguidores;
      if (!r || r.curtidas == null || r.comentarios == null || !base) return null;
      return ((r.curtidas + r.comentarios) / base) * 100;
    });
    if (!u) continue;
    const nota = interpolar(u.valor, porViews ? CURVAS.engajamentoViews : CURVAS.engajamentoSeguidores);
    if (melhor && nota <= melhor.nota!) continue;
    melhor = {
      nota,
      cobertura: 1,
      motivo: `${num(u.valor, 2)}% de curtidas e comentários por ${porViews ? "view" : "seguidor"} no ${TIPO_LINK_LABEL[rede]}`,
    };
  }
  return melhor ?? { nota: null, cobertura: 0, motivo: "Faltam curtidas, comentários e seguidores (no TikTok, views) na mesma medição" };
}

function canal(ms: Medicao[]): NotaCriterio {
  const membros = ultimo(ms, (m) => m.canalMembros);
  const views = ultimo(ms, (m) => (m.canalViews != null && m.canalMembros ? (m.canalViews / m.canalMembros) * 100 : null));
  const p = ponderar([
    { peso: PESOS_CANAL.tamanho, nota: membros && interpolar(membros.valor, CURVAS.canalMembros) },
    { peso: PESOS_CANAL.views, nota: views && interpolar(views.valor, CURVAS.canalViews) },
  ]);
  const partes = [
    membros ? `${num(membros.valor, 0)} membros` : "membros: não sei",
    views ? `cada post é visto por ${num(views.valor)}% deles` : "views por post: não sei",
  ];
  return { ...p, motivo: p.nota == null ? "Sem dados do canal" : partes.join(", ") };
}

function oferta(checklist: Checklist): NotaCriterio {
  const verificados = ITENS_CHECKLIST.filter((i) => checklist[i] === "SIM" || checklist[i] === "NAO");
  const p = ponderar(
    ITENS_CHECKLIST.map((i) => ({
      peso: CHECKLIST[i].peso,
      nota: checklist[i] === "SIM" ? 100 : checklist[i] === "NAO" ? 0 : null,
    })),
  );
  const tem = verificados.filter((i) => checklist[i] === "SIM").length;
  return {
    ...p,
    motivo: verificados.length
      ? `Tem ${tem} de ${verificados.length} itens verificados do funil${verificados.length < ITENS_CHECKLIST.length ? ` (faltam ${ITENS_CHECKLIST.length - verificados.length})` : ""}`
      : "Nenhum item do funil verificado",
  };
}

function escala(ms: Medicao[]): NotaCriterio {
  const ativos = ultimo(ms, (m) => m.anunciosAtivos);
  let dias = ultimo(ms, (m) => m.anuncioDiasNoAr);
  // anúncios já encerrados: os dias de uma medição anterior não valem mais
  if (ativos?.valor === 0 && dias && new Date(dias.medicao.medidoEm) < new Date(ativos.medicao.medidoEm)) dias = null;
  const posts = REDES.map((r) => ultimo(ms, (m) => daRede(m, r)?.postsSemana)?.valor).filter((v) => v != null);
  const maisPosts = posts.length ? Math.max(...posts) : null;
  const p = ponderar([
    { peso: PESOS_ESCALA.anuncios, nota: ativos && interpolar(ativos.valor, CURVAS.anunciosAtivos) },
    { peso: PESOS_ESCALA.dias, nota: dias && interpolar(dias.valor, CURVAS.anuncioDias) },
    { peso: PESOS_ESCALA.posts, nota: maisPosts == null ? null : interpolar(maisPosts, CURVAS.postsSemana) },
  ]);
  const partes = [
    ativos ? `${num(ativos.valor, 0)} anúncio(s) ativo(s)` : "anúncios: não sei",
    dias ? `o mais antigo há ${num(dias.valor, 0)} dias` : "dias no ar: não sei",
    maisPosts == null ? "posts: não sei" : `${num(maisPosts)} posts por semana`,
  ];
  return { ...p, motivo: p.nota == null ? "Sem dados de anúncios e posts" : partes.join(", ") };
}

export function faixaDoScore(score: number): FaixaId {
  return FAIXAS.find((f) => score >= f.min)!.id;
}

export function calcularScore(objetivo: Objetivo, checklist: Checklist, medicoes: Medicao[]): Score {
  const ms = validas(medicoes);
  const base: Record<Criterio, NotaCriterio> = {
    crescimento: crescimento(ms),
    engajamento: engajamento(ms),
    canal: canal(ms),
    oferta: oferta(checklist),
    escala: escala(ms),
  };
  if (OFERTA_INVERTIDA[objetivo] && base.oferta.nota != null) {
    base.oferta = {
      ...base.oferta,
      nota: 100 - base.oferta.nota,
      motivo: `${base.oferta.motivo}. Nota invertida: funil fraco é oportunidade de parceria`,
    };
  }
  const pesos = PESOS[objetivo];
  const criterios = CRITERIOS.map((c) => ({
    ...base[c],
    nota: base[c].nota == null ? null : arredondar(base[c].nota),
    criterio: c,
    peso: pesos[c],
  }));
  const { nota } = ponderar(CRITERIOS.map((c) => ({ peso: pesos[c], nota: base[c].nota })));
  const totalPesos = CRITERIOS.reduce((s, c) => s + pesos[c], 0);
  const confianca = arredondar((CRITERIOS.reduce((s, c) => s + pesos[c] * base[c].cobertura, 0) / totalPesos) * 100);
  const score = nota == null ? null : arredondar(nota);
  return {
    objetivo,
    score,
    confianca,
    provisorio: score != null && confianca < CONFIANCA_MINIMA,
    faixa: score == null ? null : faixaDoScore(score),
    criterios,
  };
}

export function calcularScores(checklist: Checklist, medicoes: Medicao[]): Record<Objetivo, Score> {
  return Object.fromEntries(OBJETIVOS.map((o) => [o, calcularScore(o, checklist, medicoes)])) as Record<Objetivo, Score>;
}

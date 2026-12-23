/** RADAR: filtros e ordem da galeria. Mesma função no painel (navegador) e no MCP. */
import { FAIXAS_PRECO, type FaixaId, type FaixaPrecoId, type Objetivo, type Status, type TipoLink } from "./config";
import type { Score, Tendencia } from "./score";

export type ItemLista = {
  id: string;
  nome: string;
  nicho: string | null;
  tags: string[];
  objetivo: Objetivo;
  status: Status;
  vamosTestar: string | null;
  fotoUrl: string | null;
  links: { tipo: TipoLink; url: string }[];
  planos: { nome: string; precoCents: number; duracaoDias: number | null }[];
  /** maior rede; null = não sei */
  seguidores: number | null;
  membros: number | null;
  anunciosAtivos: number | null;
  tendencia: Tendencia | null;
  scores: Record<Objetivo, Score>;
  ultimaMedicao: string | null;
  createdAt: string;
};

export const ORDENS = ["score", "crescimento", "data"] as const;
export type Ordem = (typeof ORDENS)[number];
export type Filtros = {
  busca?: string;
  nicho?: string;
  objetivo?: Objetivo;
  status?: Status;
  faixa?: FaixaId | "sem_score";
  preco?: FaixaPrecoId;
  comAnuncio?: boolean;
  comCheckout?: boolean;
  ordem?: Ordem;
};

const simples = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** maior primeiro; sem dado vai para o fim */
const desc = (a: number | null | undefined, b: number | null | undefined) => (b ?? -Infinity) - (a ?? -Infinity) || 0;

export function filtrar<T extends ItemLista>(itens: T[], f: Filtros): T[] {
  const termos = simples(f.busca || "").split(/\s+/).filter(Boolean);
  const preco = FAIXAS_PRECO.find((p) => p.id === f.preco);
  return itens
    .filter((i) => {
      const s = i.scores[i.objetivo];
      const texto = simples([i.nome, i.nicho, ...i.tags, ...i.links.map((l) => l.url)].filter(Boolean).join(" "));
      return (
        termos.every((t) => texto.includes(t)) &&
        (!f.nicho || simples(i.nicho || "") === simples(f.nicho)) &&
        (!f.objetivo || i.objetivo === f.objetivo) &&
        (!f.status || i.status === f.status) &&
        (!f.faixa || (f.faixa === "sem_score" ? s.score == null : s.faixa === f.faixa)) &&
        (!preco || i.planos.some((p) => p.precoCents >= preco.min && p.precoCents <= preco.max)) &&
        (!f.comAnuncio || (i.anunciosAtivos ?? 0) > 0) &&
        (!f.comCheckout || i.links.some((l) => l.tipo === "CHECKOUT"))
      );
    })
    .sort((a, b) => {
      const data = b.createdAt.localeCompare(a.createdAt);
      if (f.ordem === "data") return data;
      if (f.ordem === "crescimento") return desc(a.tendencia?.variacao30d, b.tendencia?.variacao30d) || data;
      return desc(a.scores[a.objetivo].score, b.scores[b.objetivo].score) || data;
    });
}

import type { ItemChecklist, Resposta, TipoLink } from "@/lib/radar/config";
import type { ItemLista } from "@/lib/radar/filtros";
import type { Medicao } from "@/lib/radar/score";

export type MedicaoFicha = Medicao & { id: string; medidoEm: string; desconsideradaEm: string | null; criadoPor: string };
export type LinkFicha = { id: string; tipo: TipoLink; url: string; observacao: string | null };

/** Resposta de GET /api/radar/[id]. */
export type Ficha = Omit<ItemLista, "links"> &
  Record<ItemChecklist, Resposta> & {
    links: LinkFicha[];
    gancho: string | null;
    modelar: string | null;
    evitar: string | null;
    observacoes: string | null;
    prints: { path: string; url: string | null }[];
    medicoes: MedicaoFicha[];
    duplicados: { url: string; operacaoId: string; nome: string }[];
    confirmadoEm: string;
    confirmadoPor: string;
  };

/** Regras do editor da Recuperação de PIX. Sem banco: serve para o navegador e para o servidor. */

/** Etapas por bot. */
export const MAX_ETAPAS = 30;

type Midia = { mediaId?: string | null; mediaUrl?: string | null; mediaType?: "photo" | "video" | null };
type Etapa = Midia & { id: string; showPlans?: boolean; discountPct?: number | null };

/** Mídia escolhida da Biblioteca (null = remover). Substitui o arquivo enviado direto. */
export const daBiblioteca = (mediaId: string | null) => ({ mediaId, mediaUrl: null, mediaType: null });

/** Arquivo enviado direto pelo painel. Substitui a mídia da Biblioteca. */
export const enviadoDireto = (mediaUrl: string, mediaType: "photo" | "video") => ({ mediaId: null, mediaUrl, mediaType });

/** Corpo do salvar. versao = a que o editor abriu: se outra pessoa ou o MCP salvou depois, o servidor recusa. */
export function corpoDoPainel<T extends Etapa>(config: { enabled: boolean; steps: T[] }, versao: string | null) {
  return {
    versao,
    enabled: config.enabled,
    steps: config.steps.map((s) => ({
      ...s,
      mediaId: s.mediaId || null,
      mediaUrl: s.mediaUrl || null,
      mediaType: s.mediaUrl ? s.mediaType || "photo" : null,
      discountPct: s.showPlans && s.discountPct ? s.discountPct : null,
    })),
  };
}

/** Quem salva sem falar de mídia não a apaga: etapa sem o campo mediaId fica com a que estava gravada. */
export function preservarMidias<T extends Etapa>(novas: T[], gravadas: Etapa[]): T[] {
  const antes = new Map(gravadas.map((s) => [s.id, s.mediaId]));
  return novas.map((s) => (s.mediaId === undefined && !s.mediaUrl && antes.get(s.id) ? { ...s, mediaId: antes.get(s.id) } : s));
}

/** Onde mais esta mídia aparece. etapas na ordem da tela; usos = os do fluxo, por mídia. */
export function tambemUsadaEm(etapa: Etapa, etapas: Etapa[], usos: Record<string, string[]>) {
  if (!etapa.mediaId) return [];
  const daRecuperacao = etapas.flatMap((s, i) => (s.id !== etapa.id && s.mediaId === etapa.mediaId ? [`etapa ${i + 1} da recuperação`] : []));
  return [...daRecuperacao, ...(usos[etapa.mediaId] ?? [])];
}

/** Bônus do plano (Plan.bonusJson). Sem dependências de servidor: o painel também usa. */

export const ENTREGAS_BONUS = ["privado", "canal", "link", "manual"] as const;
export type EntregaBonus = (typeof ENTREGAS_BONUS)[number];

export type Bonus = {
  /** o que a pessoa ganha (vira o título da mensagem) */
  nome: string;
  entrega: EntregaBonus;
  /** texto que vai junto (HTML do Telegram) */
  mensagem: string;
  /** privado: fotos e vídeos da Biblioteca do bot, na ordem de envio (2 ou mais saem como álbum) */
  midiaIds: string[];
  /** canal: canal extra liberado pela duração do plano */
  canalId: string | null;
  /** link: endereço enviado */
  link: string | null;
};

export const MAX_BONUS = 5;
/** limite do álbum no Telegram */
export const MAX_MIDIAS_BONUS = 10;

export const bonusVazio = (): Bonus => ({ nome: "", entrega: "privado", mensagem: "", midiaIds: [], canalId: null, link: null });

/** Lê o JSON do banco sem quebrar com valor antigo ou inválido. */
export function lerBonus(json: string | null | undefined): Bonus[] {
  try {
    const lista = JSON.parse(json || "[]");
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((b) => b && typeof b.nome === "string" && ENTREGAS_BONUS.includes(b.entrega))
      .map(({ midiaId, ...b }) => ({
        ...bonusVazio(),
        ...b,
        // formato antigo: uma mídia só, em midiaId
        midiaIds: Array.isArray(b.midiaIds) ? b.midiaIds : midiaId ? [midiaId] : [],
      }));
  } catch {
    return [];
  }
}

/** O que falta preencher, ou null se está completo. */
export function problemaDoBonus(b: Bonus): string | null {
  if (!b.nome.trim()) return "Escreva o que a pessoa ganha no bônus.";
  if (b.entrega === "privado" && !b.mensagem.trim() && !b.midiaIds.length) return `Bônus “${b.nome}”: coloque uma mensagem ou uma mídia.`;
  if (b.entrega === "canal" && !b.canalId) return `Bônus “${b.nome}”: escolha o canal.`;
  if (b.entrega === "link" && !/^https?:\/\/\S+$/i.test(b.link ?? "")) return `Bônus “${b.nome}”: coloque um link começando com https://`;
  return null;
}

/**
 * Dicionário único dos valores técnicos que vêm do banco (inglês/snake_case)
 * para o texto que aparece no painel. Nunca mostre o valor cru na tela: use rotulo().
 */
import type { BadgeTone } from "@/components/ui";

type Rotulo = { label: string; tone?: BadgeTone };

const DICIONARIO = {
  /** Order.status */
  pedido: {
    paid: { label: "Pago", tone: "success" },
    pending: { label: "Pendente", tone: "warning" },
    expired: { label: "Expirado", tone: "neutral" },
    canceled: { label: "Cancelado", tone: "danger" },
    cancelled: { label: "Cancelado", tone: "danger" },
    refunded: { label: "Estornado", tone: "info" },
    failed: { label: "Falhou", tone: "danger" },
  },
  /** Order.type e Offer.type */
  tipoPedido: {
    principal: { label: "Principal" },
    order_bump: { label: "Order bump", tone: "info" },
    upsell: { label: "Upsell", tone: "info" },
    downsell: { label: "Downsell", tone: "info" },
    renewal: { label: "Renovação", tone: "accent" },
  },
  /** Membership.status */
  membro: {
    active: { label: "Ativo", tone: "success" },
    expired: { label: "Expirado", tone: "neutral" },
    revoked: { label: "Revogado", tone: "danger" },
    pending: { label: "Pendente", tone: "warning" },
  },
  /** Plan.billingType */
  cobranca: {
    one_time: { label: "Pagamento único" },
    subscription: { label: "Assinatura" },
  },
  /** Plan.deliveryType */
  entrega: {
    channel: { label: "Canal" },
    link: { label: "Link" },
    message: { label: "Mensagem" },
    manual: { label: "Manual" },
  },
  /** Plan.accessMethod */
  acesso: {
    invite_link: { label: "Link de convite" },
    auto_add: { label: "Adição automática" },
  },
  /** Mailing.status */
  disparo: {
    draft: { label: "Rascunho", tone: "neutral" },
    scheduled: { label: "Agendado", tone: "info" },
    active: { label: "Enviando", tone: "accent" },
    sent: { label: "Enviado", tone: "success" },
    paused: { label: "Pausado", tone: "warning" },
    failed: { label: "Falhou", tone: "danger" },
  },
  /** Mailing.sendType */
  envio: {
    once: { label: "Envio único" },
    recurring: { label: "Recorrente" },
  },
  /** Channel.type */
  chat: {
    channel: { label: "Canal" },
    supergroup: { label: "Supergrupo" },
    group: { label: "Grupo" },
  },
} satisfies Record<string, Record<string, Rotulo>>;

export type Dominio = keyof typeof DICIONARIO;

/** Rótulo e tom de um valor técnico. Valor desconhecido vira texto legível, nunca snake_case. */
export function rotulo(dominio: Dominio, valor: string | null | undefined): Required<Rotulo> {
  if (!valor) return { label: "—", tone: "neutral" };
  const r = (DICIONARIO[dominio] as Record<string, Rotulo>)[valor];
  if (r) return { label: r.label, tone: r.tone ?? "neutral" };
  const legivel = valor.replace(/_/g, " ");
  return { label: legivel.charAt(0).toUpperCase() + legivel.slice(1), tone: "neutral" };
}

/** Atalho para quando só o texto importa. */
export const texto = (dominio: Dominio, valor: string | null | undefined) => rotulo(dominio, valor).label;

/** Opções de <select> a partir de um domínio. */
export function opcoes(dominio: Dominio) {
  return Object.entries(DICIONARIO[dominio]).map(([value, r]) => ({ value, label: (r as Rotulo).label }));
}

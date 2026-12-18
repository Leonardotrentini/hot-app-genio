/**
 * x1: anúncio → conversa privada com uma conta pessoal do Telegram (sem bot nem grupo no meio).
 *
 * O /go abre t.me/<conta> com a mensagem já escrita e o código do clique no fim. Quando a pessoa envia:
 *  - conta com o bot conectado (Telegram Business): o bot vê a mensagem, lê o código e liga o clique sozinho;
 *  - conta sem o bot conectado: o atendente cola o código no painel.
 * PIX e venda do x1 são marcados no painel. O texto das conversas nunca é gravado.
 *
 * x1 automático: com a conta conectada, a 1ª mensagem com o código do anúncio dispara as etapas "x1" do bot
 * (enviadas pela própria conta). Os links para o bot levam o código do clique: a pessoa abre o bot, vê os
 * planos, paga o PIX e o bot entrega o acesso e segue o fluxo de pós-compra. Se o dono da conta responder
 * à mão, as etapas pendentes param.
 */
import { prisma } from "./prisma";
import { clickIdFromPayload, clickPayload, dispararConversao, vincularClique } from "./tracking";

type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
type BusinessConnection = { id: string; user: TgUser; is_enabled: boolean };
type BusinessMessage = {
  business_connection_id?: string;
  chat?: { id: number; type?: string };
  from?: TgUser;
  /** preenchido quando a mensagem foi enviada por um bot em nome da conta */
  sender_business_bot?: TgUser;
  text?: string;
  caption?: string;
};
export type UpdateX1 = { business_connection?: BusinessConnection; business_message?: BusinessMessage };

export const normUsername = (v: string) =>
  v.trim().replace(/^(?:https?:\/\/)?t\.me\//i, "").replace(/^@/, "").toLowerCase();

export function linkX1(conta: { username: string; mensagem: string }, clickId: string) {
  const texto = `${conta.mensagem} (cód. ${clickPayload(clickId)})`;
  return `https://t.me/${conta.username}?text=${encodeURIComponent(texto)}`;
}

/** Acha o código "c_<12 caracteres>" no meio do texto. */
export function clickIdDoTexto(texto: string | null | undefined) {
  const m = /(?:^|[^a-z0-9_])(c_[a-z0-9]{12})(?![a-z0-9])/i.exec(texto || "");
  return clickIdFromPayload(m?.[1].toLowerCase());
}

/** O clique só vale se o link dele aponta para esta conta. */
async function cliqueDaConta(clickId: string, accountId: string) {
  const click = await prisma.trackingClick.findUnique({ where: { id: clickId }, select: { linkId: true } });
  if (!click?.linkId) return false;
  const link = await prisma.smartLink.findUnique({ where: { id: click.linkId }, select: { x1AccountId: true } });
  return link?.x1AccountId === accountId;
}

type Conta = { id: string; nome: string; botId: string };
type Pessoa = { telegramUserId: string; username?: string | null; firstName?: string | null; lastName?: string | null };

/**
 * Registra a conversa (uma por pessoa e conta). A conversão só sai quando há um clique novo ligado:
 * sem código não dá para separar lead novo de contato antigo da conta.
 */
async function registrarConversa(conta: Conta, pessoa: Pessoa, codigo: string | null): Promise<string | null> {
  const chave = { accountId: conta.id, telegramUserId: pessoa.telegramUserId };
  await prisma.x1Conversa.createMany({
    data: [{ ...chave, username: pessoa.username ?? null, firstName: pessoa.firstName ?? null, lastName: pessoa.lastName ?? null }],
    skipDuplicates: true,
  });
  if (!codigo || !(await cliqueDaConta(codigo, conta.id))) return null;
  const click = await vincularClique(codigo, { telegramUserId: pessoa.telegramUserId, botId: conta.botId });
  if (!click) return null;
  const novo = await prisma.x1Conversa.updateMany({
    where: { ...chave, OR: [{ clickId: null }, { clickId: { not: click.id } }] },
    data: { clickId: click.id },
  });
  if (!novo.count) return null;
  await dispararConversao({
    tipo: "x1_conversa",
    botId: conta.botId,
    telegramUserId: pessoa.telegramUserId,
    clickId: click.id,
    x1: { accountId: conta.id, conta: conta.nome, firstName: pessoa.firstName, lastName: pessoa.lastName },
  });
  return click.id;
}

/** Começa as etapas "x1" do bot para quem chegou de um anúncio (clique novo ligado à conversa). */
async function iniciarFluxoX1(conta: Conta, conexao: string, telegramUserId: string, clickId: string) {
  const bot = await prisma.bot.findUnique({ where: { id: conta.botId }, select: { username: true } });
  if (!bot?.username) return;
  const { onX1Flow } = await import("./flow-steps");
  await onX1Flow(conta.botId, telegramUserId, { conexao, botUsername: bot.username, payload: clickPayload(clickId) }).catch((e) =>
    console.error("[x1] fluxo", e instanceof Error ? e.message : e),
  );
}

/** Bot conectado/desconectado da conta. Só vale para contas cadastradas: qualquer pessoa pode conectar o bot à própria conta. */
async function aplicarConexao(botId: string, c: BusinessConnection) {
  const userId = String(c.user.id);
  if (!c.is_enabled) {
    await prisma.x1Account.updateMany({
      where: { botId, businessConnectionId: c.id },
      data: { businessConnectionId: null, conectadoEm: null },
    });
    return;
  }
  const username = c.user.username?.toLowerCase();
  await prisma.x1Account.updateMany({
    where: { botId, OR: [{ telegramUserId: userId }, ...(username ? [{ telegramUserId: null, username }] : [])] },
    data: { telegramUserId: userId, businessConnectionId: c.id, conectadoEm: new Date() },
  });
}

/** Trata os updates do Telegram Business. Devolve true se o update era de x1. */
export async function tratarUpdateX1(
  botId: string,
  update: UpdateX1,
  buscarConexao: (id: string) => Promise<BusinessConnection>,
) {
  if (update.business_connection) {
    await aplicarConexao(botId, update.business_connection);
    return true;
  }
  const m = update.business_message;
  if (!m) return false;
  const conexao = m.business_connection_id;
  if (!conexao || !m.from || m.from.is_bot || !m.chat) return true;

  const achar = () => prisma.x1Account.findUnique({ where: { businessConnectionId: conexao } });
  let conta = await achar();
  if (!conta && (await prisma.x1Account.count({ where: { botId, businessConnectionId: null } }))) {
    // conexão feita antes do cadastro da conta no painel
    const c = await buscarConexao(conexao).catch(() => null);
    if (c?.is_enabled) {
      await aplicarConexao(botId, c);
      conta = await achar();
    }
  }
  if (!conta || conta.botId !== botId) return true;
  // mensagem enviada pela própria conta (no privado, chat.id = cliente)
  if (m.from.id !== m.chat.id) {
    // o dono respondeu à mão (não foi o bot em nome dele): para as etapas automáticas dessa pessoa
    if (!m.sender_business_bot) {
      const { stopX1Flow } = await import("./flow-steps");
      await stopX1Flow(botId, String(m.chat.id)).catch(() => 0);
    }
    return true;
  }

  const clickNovo = await registrarConversa(
    conta,
    {
      telegramUserId: String(m.from.id),
      username: m.from.username,
      firstName: m.from.first_name,
      lastName: m.from.last_name,
    },
    clickIdDoTexto(m.text || m.caption),
  );
  // só quem chegou de um anúncio (código novo) entra no fluxo: contatos antigos da conta não recebem nada
  if (clickNovo) await iniciarFluxoX1(conta, conexao, String(m.from.id), clickNovo);
  return true;
}

/** Conta sem o bot conectado: o atendente cola o código (ou a mensagem inteira) que chegou na conversa. */
export async function registrarPorCodigo(accountId: string, texto: string) {
  const clickId = clickIdDoTexto(texto);
  if (!clickId) throw new Error("Código não encontrado. Ele começa com c_ e vem no fim da mensagem.");
  const conta = await prisma.x1Account.findUnique({ where: { id: accountId } });
  if (!conta) throw new Error("Conta não encontrada");
  if (!(await cliqueDaConta(clickId, conta.id))) throw new Error("Esse código não é de um link desta conta");
  if (await prisma.x1Conversa.findFirst({ where: { accountId, clickId } })) throw new Error("Essa conversa já está registrada");
  const click = await prisma.trackingClick.findUnique({ where: { id: clickId }, select: { telegramUserId: true } });
  if (click?.telegramUserId) throw new Error("Esse código já foi usado por outra pessoa");
  await registrarConversa(conta, { telegramUserId: `cod:${clickId}` }, clickId);
}

async function dispararVenda(tipo: "pix_gerado" | "compra", vendaId: string) {
  const v = await prisma.x1Venda.findUnique({ where: { id: vendaId }, include: { conversa: { include: { account: true } } } });
  if (!v) return;
  const { conversa } = v;
  await dispararConversao({
    tipo,
    botId: conversa.account.botId,
    telegramUserId: conversa.telegramUserId,
    clickId: conversa.clickId,
    orderId: `x1_${v.id}`,
    valorCents: v.valorCents,
    x1: { accountId: conversa.accountId, conta: conversa.account.nome, firstName: conversa.firstName, lastName: conversa.lastName },
  });
}

/**
 * O /start veio de um link enviado no x1? ("x1" ou o código de um clique de link de conta x1.)
 * Aí o bot mostra os planos na hora: a pessoa clicou para comprar.
 */
export async function startDoX1(payload: string | null | undefined) {
  if (!payload) return false;
  if (payload === "x1") return true;
  const clickId = clickIdFromPayload(payload);
  if (!clickId) return false;
  const click = await prisma.trackingClick.findUnique({ where: { id: clickId }, select: { linkId: true } });
  if (!click?.linkId) return false;
  const link = await prisma.smartLink.findUnique({ where: { id: click.linkId }, select: { x1AccountId: true } });
  return Boolean(link?.x1AccountId);
}

/** PIX enviado no x1 (fica pendente até marcar como pago). */
export async function registrarPixX1(conversaId: string, valorCents: number) {
  const v = await prisma.x1Venda.create({ data: { conversaId, valorCents } });
  await dispararVenda("pix_gerado", v.id);
  return v.id;
}

/** Marca como pago. Clique repetido não dispara a compra de novo. */
export async function marcarPagoX1(vendaId: string) {
  const r = await prisma.x1Venda.updateMany({ where: { id: vendaId, status: "pix" }, data: { status: "pago", paidAt: new Date() } });
  if (r.count) await dispararVenda("compra", vendaId);
  return r.count > 0;
}

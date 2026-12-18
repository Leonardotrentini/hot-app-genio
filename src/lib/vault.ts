/**
 * Canal-cofre: detecção automática dos chats onde o bot é admin, validação real
 * (envia e apaga uma mensagem) e verificação periódica.
 * Nenhuma função aqui devolve token, URL de arquivo ou file_id.
 */
import { prisma } from "./prisma";

export const VAULT_ALERT_ACTION = "vault_broken";
const CHAT_TYPES = ["channel", "supergroup", "group"] as const;

/** Subconjunto da Bot API usado aqui (permite testar sem rede). */
export type VaultApi = {
  getMe(): Promise<{ id: number; username?: string }>;
  getChat(chatId: string): Promise<{ id: number; type: string; title?: string; username?: string }>;
  getChatMember(chatId: string, userId: number): Promise<MemberLike>;
  sendMessage(chatId: string, text: string, opts?: Record<string, unknown>): Promise<{ message_id: number }>;
  deleteMessage(chatId: string, messageId: number): Promise<unknown>;
};

type MemberLike = {
  status: string;
  can_post_messages?: boolean;
  can_delete_messages?: boolean;
  can_invite_users?: boolean;
};

type ChatLike = { id: number | string; type: string; title?: string };

async function apiFor(botId: string): Promise<VaultApi> {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { tokenEnc: true } });
  if (!bot) throw new Error("Bot não encontrado");
  const { createTelegramClient } = await import("./telegram");
  return createTelegramClient(bot.tokenEnc).api as unknown as VaultApi;
}

function telegramMessage(e: unknown) {
  const err = e as { description?: string; message?: string };
  return err?.description ? `Telegram: ${err.description}` : err?.message || "Falha no Telegram";
}

/** Permissões que importam. Em grupos, admin sempre pode postar (o campo só existe em canais). */
export function permissionsOf(chatType: string, m: MemberLike) {
  const isAdmin = m.status === "administrator" || m.status === "creator";
  return {
    botStatus: m.status,
    canPostMessages: isAdmin && (chatType === "channel" ? m.status === "creator" || Boolean(m.can_post_messages) : true),
    canDeleteMessages: isAdmin && (m.status === "creator" || Boolean(m.can_delete_messages)),
    canInviteUsers: isAdmin && (m.status === "creator" || Boolean(m.can_invite_users)),
  };
}

/** Problema de permissão para ser cofre, ou null se está tudo certo. */
export function vaultPermissionProblem(p: ReturnType<typeof permissionsOf>) {
  if (p.botStatus !== "administrator" && p.botStatus !== "creator") {
    return `o bot não é administrador do chat (status: ${p.botStatus})`;
  }
  if (!p.canPostMessages) return "o bot é admin mas não pode postar mensagens (ative “Publicar mensagens”)";
  if (!p.canDeleteMessages) return "o bot é admin mas não pode apagar mensagens (ative “Apagar mensagens”)";
  return null;
}

// ───────────────────────── Uso do chat ─────────────────────────

/** O chat é canal de venda? (ligado a algum plano ou com membros ativos) */
export async function salesUsage(chatId: string) {
  const channels = await prisma.channel.findMany({ where: { chatId }, select: { id: true, title: true } });
  if (!channels.length) return null;
  const ids = channels.map((c) => c.id);
  const plans = await prisma.plan.findMany({
    where: {
      OR: [{ channelId: { in: ids } }, ...ids.map((id) => ({ extraChannelIdsJson: { contains: id } }))],
    },
    select: { name: true },
  });
  const members = await prisma.membership.count({ where: { channelId: { in: ids }, status: "active" } });
  if (!plans.length && !members) return null;
  return { planos: plans.map((p) => p.name), membrosAtivos: members };
}

export const SALES_BLOCK_MESSAGE = "esse canal tem clientes; use um canal privado separado";

// ───────────────────────── Detecção (webhook) ─────────────────────────

async function markVaultBroken(botId: string, reason: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { vaultStatus: true, vaultChatId: true } });
  await prisma.bot.update({
    where: { id: botId },
    data: { vaultStatus: "quebrado", vaultError: reason, vaultCheckedAt: new Date() },
  });
  if (bot?.vaultStatus !== "quebrado") {
    await prisma.auditLog.create({
      data: { botId, action: VAULT_ALERT_ACTION, meta: JSON.stringify({ chatId: bot?.vaultChatId, motivo: reason }) },
    });
  }
}

/** Trata um update my_chat_member: grava/atualiza o chat detectado e marca o cofre como quebrado se preciso. */
export async function recordChatMember(botId: string, chat: ChatLike, member: MemberLike) {
  if (!CHAT_TYPES.includes(chat.type as (typeof CHAT_TYPES)[number])) return null;
  const chatId = String(chat.id);
  const perms = permissionsOf(chat.type, member);
  const row = await prisma.detectedChat.upsert({
    where: { botId_chatId: { botId, chatId } },
    update: { title: chat.title || chatId, type: chat.type, ...perms },
    create: { botId, chatId, title: chat.title || chatId, type: chat.type, ...perms },
  });

  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { vaultChatId: true } });
  if (bot?.vaultChatId === chatId) {
    const problem = vaultPermissionProblem(perms);
    if (problem) await markVaultBroken(botId, problem);
    else if (chat.title) await prisma.bot.update({ where: { id: botId }, data: { vaultTitle: chat.title } });
  }
  return row;
}

// ───────────────────────── Validação ─────────────────────────

export type VaultCheck =
  | { ok: true; chatId: string; titulo: string }
  | { ok: false; chatId: string; titulo?: string; erro: string };

/** Valida um chat como cofre: admin + postar + apagar, não é canal de venda e o envio/remoção real funciona. */
export async function validateVault(botId: string, chatId: string, api?: VaultApi): Promise<VaultCheck> {
  const tg = api ?? (await apiFor(botId));
  let titulo: string | undefined;
  try {
    const chat = await tg.getChat(chatId);
    titulo = chat.title || String(chat.id);
    if (!CHAT_TYPES.includes(chat.type as (typeof CHAT_TYPES)[number])) {
      return { ok: false, chatId, titulo, erro: "O cofre precisa ser um canal ou grupo" };
    }
    if (chat.username) {
      return { ok: false, chatId, titulo, erro: "O canal-cofre precisa ser PRIVADO (sem @username público)" };
    }
    const me = await tg.getMe();
    const member = await tg.getChatMember(chatId, me.id);
    const perms = permissionsOf(chat.type, member);
    await prisma.detectedChat.upsert({
      where: { botId_chatId: { botId, chatId } },
      update: { title: titulo, type: chat.type, ...perms },
      create: { botId, chatId, title: titulo, type: chat.type, ...perms },
    });
    const problem = vaultPermissionProblem(perms);
    if (problem) return { ok: false, chatId, titulo, erro: `Não dá para usar como cofre: ${problem}` };
  } catch (e) {
    return { ok: false, chatId, titulo, erro: `O bot não acessa esse chat. ${telegramMessage(e)}` };
  }

  const sales = await salesUsage(chatId);
  if (sales) {
    return { ok: false, chatId, titulo, erro: `Não dá para usar como cofre: ${SALES_BLOCK_MESSAGE}` };
  }

  // teste real: envia e apaga
  try {
    const msg = await tg.sendMessage(chatId, "🔒 Teste do cofre HOT Ops (apagando…)", { disable_notification: true });
    await tg.deleteMessage(chatId, msg.message_id);
  } catch (e) {
    return { ok: false, chatId, titulo, erro: `Teste de envio/remoção falhou. ${telegramMessage(e)}` };
  }
  return { ok: true, chatId, titulo: titulo || chatId };
}

/** Resolve o chat pelo título entre os chats detectados do bot. */
export async function resolveChatByTitle(botId: string, titulo: string) {
  const wanted = titulo.trim().toLowerCase();
  const chats = await prisma.detectedChat.findMany({ where: { botId } });
  const exact = chats.filter((c) => c.title.trim().toLowerCase() === wanted);
  const matches = exact.length ? exact : chats.filter((c) => c.title.toLowerCase().includes(wanted));
  if (!matches.length) {
    throw new Error(
      `Nenhum chat detectado com o título "${titulo}". Adicione o bot como admin do canal e veja listar_chats_detectados.`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Mais de um chat com o título "${titulo}": ${matches.map((c) => `"${c.title}" (${c.chatId})`).join(", ")}. Use o chatId.`,
    );
  }
  return matches[0];
}

export async function setVaultChannel(input: { botId: string; chatId?: string; titulo?: string }, api?: VaultApi) {
  const bot = await prisma.bot.findUnique({ where: { id: input.botId }, select: { id: true } });
  if (!bot) throw new Error("Bot não encontrado");
  let chatId = input.chatId?.trim();
  if (!chatId) {
    if (!input.titulo) throw new Error("Informe chatId ou titulo");
    chatId = (await resolveChatByTitle(input.botId, input.titulo)).chatId;
  }
  const check = await validateVault(input.botId, chatId, api);
  if (!check.ok) throw new Error(check.erro);
  await prisma.bot.update({
    where: { id: input.botId },
    data: { vaultChatId: chatId, vaultTitle: check.titulo, vaultStatus: "ok", vaultError: null, vaultCheckedAt: new Date() },
  });
  return { ok: true, botId: input.botId, cofre: { titulo: check.titulo, chatId, status: "ok" as const } };
}

// ───────────────────────── Consulta / verificação ─────────────────────────

export async function vaultInfo(botId: string) {
  const bot = await prisma.bot.findUnique({
    where: { id: botId },
    select: { vaultChatId: true, vaultTitle: true, vaultStatus: true, vaultError: true, vaultCheckedAt: true },
  });
  if (!bot) throw new Error("Bot não encontrado");
  if (!bot.vaultChatId) return { definido: false, status: "nao_definido" as const };
  const midias = await prisma.media.count({ where: { botId, status: "ready" } });
  return {
    definido: true,
    titulo: bot.vaultTitle,
    chatId: bot.vaultChatId,
    status: (bot.vaultStatus === "quebrado" ? "quebrado" : bot.vaultStatus === "ok" ? "ok" : "nao_verificado") as
      | "ok"
      | "quebrado"
      | "nao_verificado",
    erro: bot.vaultError,
    ultimaVerificacao: bot.vaultCheckedAt,
    midiasGuardadas: midias,
  };
}

/** Verifica o cofre de cada bot (ou só os vencidos há mais de `olderThanMs`). */
export async function verifyAllVaults(
  opts: { olderThanMs?: number; botId?: string; apiFor?: (botId: string) => Promise<VaultApi> } = {},
) {
  const cutoff = opts.olderThanMs ? new Date(Date.now() - opts.olderThanMs) : null;
  const bots = await prisma.bot.findMany({
    where: {
      vaultChatId: { not: null },
      ...(opts.botId ? { id: opts.botId } : {}),
      ...(cutoff ? { OR: [{ vaultCheckedAt: null }, { vaultCheckedAt: { lt: cutoff } }] } : {}),
    },
    select: { id: true, name: true, username: true, vaultChatId: true },
  });
  const report = [];
  for (const b of bots) {
    const api = opts.apiFor ? await opts.apiFor(b.id) : undefined;
    const check = await validateVault(b.id, b.vaultChatId!, api).catch(
      (e): VaultCheck => ({ ok: false, chatId: b.vaultChatId!, erro: telegramMessage(e) }),
    );
    if (check.ok) {
      await prisma.bot.update({
        where: { id: b.id },
        data: { vaultStatus: "ok", vaultError: null, vaultTitle: check.titulo, vaultCheckedAt: new Date() },
      });
    } else {
      await markVaultBroken(b.id, check.erro);
    }
    report.push({
      bot: b.username ? `@${b.username}` : b.name,
      botId: b.id,
      cofre: check.titulo ?? null,
      chatId: check.chatId,
      status: check.ok ? "ok" : "quebrado",
      ...(check.ok ? {} : { erro: check.erro }),
    });
  }
  return { verificados: report.length, quebrados: report.filter((r) => r.status === "quebrado").length, cofres: report };
}

/** Bloqueia a importação se o cofre não serve. */
export async function assertVaultUsable(bot: { id: string; vaultChatId: string | null; vaultStatus?: string | null; vaultError?: string | null }) {
  if (!bot.vaultChatId) {
    throw new Error("Cofre não definido. Crie um canal privado, adicione o bot como admin e use definir_canal_cofre.");
  }
  if (bot.vaultStatus === "quebrado") {
    throw new Error(
      `Cofre quebrado${bot.vaultError ? ` (${bot.vaultError})` : ""}. Corrija as permissões do bot ou troque o cofre (definir_canal_cofre) e rode verificar_cofres.`,
    );
  }
  if (await salesUsage(bot.vaultChatId)) {
    throw new Error(`O cofre deste bot é um canal de venda: ${SALES_BLOCK_MESSAGE}. Troque o cofre.`);
  }
}

/** Chats detectados com o uso de cada um (venda / cofre). */
export async function listDetectedChats(input: { botId?: string; apenasAdmin?: boolean }) {
  const rows = await prisma.detectedChat.findMany({
    where: {
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.apenasAdmin !== false ? { botStatus: { in: ["administrator", "creator"] } } : {}),
    },
    include: { bot: { select: { username: true, name: true } } },
    orderBy: { updatedAt: "desc" },
  });
  const vaults = await prisma.bot.findMany({
    where: { vaultChatId: { in: rows.map((r) => r.chatId) } },
    select: { vaultChatId: true, username: true, name: true },
  });
  const out = [];
  for (const r of rows) {
    const sales = await salesUsage(r.chatId);
    const cofreDe = vaults.filter((v) => v.vaultChatId === r.chatId).map((v) => (v.username ? `@${v.username}` : v.name));
    out.push({
      botId: r.botId,
      bot: r.bot.username ? `@${r.bot.username}` : r.bot.name,
      chatId: r.chatId,
      titulo: r.title,
      tipo: r.type,
      status: r.botStatus,
      permissoes: { postar: r.canPostMessages, apagar: r.canDeleteMessages, convidar: r.canInviteUsers },
      usoVenda: sales ? { planos: sales.planos, membrosAtivos: sales.membrosAtivos } : null,
      usoCofre: cofreDe.length ? cofreDe : null,
      podeSerCofre: !sales && !vaultPermissionProblem({
        botStatus: r.botStatus,
        canPostMessages: r.canPostMessages,
        canDeleteMessages: r.canDeleteMessages,
        canInviteUsers: r.canInviteUsers,
      }),
      atualizadoEm: r.updatedAt,
    });
  }
  return out;
}

/** Backfill: consulta getChat/getChatMember dos chats já conhecidos (canais vinculados + cofres). */
export async function backfillDetectedChats(opts: { apiFor?: (botId: string) => Promise<VaultApi> } = {}) {
  const bots = await prisma.bot.findMany({
    select: { id: true, vaultChatId: true, channels: { select: { chatId: true } } },
  });
  const report = [];
  for (const b of bots) {
    const chatIds = [...new Set([...b.channels.map((c) => c.chatId), ...(b.vaultChatId ? [b.vaultChatId] : [])])].filter(
      (id) => !id.startsWith("pending:"),
    );
    if (!chatIds.length) continue;
    let tg: VaultApi;
    try {
      tg = opts.apiFor ? await opts.apiFor(b.id) : await apiFor(b.id);
    } catch {
      report.push({ botId: b.id, erro: "token inválido" });
      continue;
    }
    let meId: number;
    try {
      meId = (await tg.getMe()).id;
    } catch (e) {
      report.push({ botId: b.id, erro: telegramMessage(e) });
      continue;
    }
    for (const chatId of chatIds) {
      try {
        const chat = await tg.getChat(chatId);
        const member = await tg.getChatMember(chatId, meId);
        const perms = permissionsOf(chat.type, member);
        await prisma.detectedChat.upsert({
          where: { botId_chatId: { botId: b.id, chatId } },
          update: { title: chat.title || chatId, type: chat.type, ...perms },
          create: { botId: b.id, chatId, title: chat.title || chatId, type: chat.type, ...perms },
        });
        report.push({ botId: b.id, chatId, titulo: chat.title, status: perms.botStatus });
        if (b.vaultChatId === chatId && chat.title) {
          await prisma.bot.update({ where: { id: b.id }, data: { vaultTitle: chat.title } });
        }
      } catch (e) {
        // sem acesso ao chat: registra como "left"
        await prisma.detectedChat.updateMany({ where: { botId: b.id, chatId }, data: { botStatus: "left" } });
        report.push({ botId: b.id, chatId, erro: telegramMessage(e) });
      }
    }
  }
  return { chats: report.length, detalhes: report };
}

/** Situação do cofre de todos os bots (para os indicadores do painel). */
export async function vaultSummary() {
  const bots = await prisma.bot.findMany({
    select: { id: true, vaultChatId: true, vaultTitle: true, vaultStatus: true, vaultError: true, vaultCheckedAt: true },
  });
  return bots.map((b) => ({
    botId: b.id,
    status: !b.vaultChatId ? "nao_definido" : b.vaultStatus === "quebrado" ? "quebrado" : b.vaultStatus === "ok" ? "ok" : "nao_verificado",
    titulo: b.vaultTitle,
    erro: b.vaultError,
    ultimaVerificacao: b.vaultCheckedAt,
  }));
}

// ───────────────────────── Cofre nunca é canal de entrega ─────────────────────────

export const VAULT_DELIVERY_BLOCK_MESSAGE =
  "Esse canal é um canal-cofre (guarda as mídias do bot) e não pode ser canal de entrega. Escolha outro canal.";

/** Chat IDs usados como cofre por algum bot. */
export async function vaultChatIdSet() {
  const bots = await prisma.bot.findMany({ where: { vaultChatId: { not: null } }, select: { vaultChatId: true } });
  return new Set(bots.map((b) => b.vaultChatId!));
}

/** Lança erro se algum dos canais (ids da tabela Channel) é cofre de algum bot. */
export async function assertNotVaultChannels(channelIds: (string | null | undefined)[]) {
  const ids = channelIds.filter((id): id is string => Boolean(id));
  if (!ids.length) return;
  const vaults = await vaultChatIdSet();
  if (!vaults.size) return;
  const channels = await prisma.channel.findMany({ where: { id: { in: ids } }, select: { chatId: true, title: true } });
  const hit = channels.find((c) => vaults.has(c.chatId));
  if (hit) throw new Error(`"${hit.title}": ${VAULT_DELIVERY_BLOCK_MESSAGE}`);
}

// ───────────────────────── Canal de venda (entrega) ─────────────────────────

/**
 * Cadastra um canal/grupo detectado como canal de venda do bot (onde quem paga é convidado).
 * Exige o bot admin com "convidar usuários"; recusa o cofre de qualquer bot. Idempotente.
 */
export async function vincularCanalVenda(input: { botId: string; chatId?: string; titulo?: string }) {
  const bot = await prisma.bot.findUnique({ where: { id: input.botId }, select: { id: true } });
  if (!bot) throw new Error("Bot não encontrado");
  let chatId = input.chatId?.trim();
  if (!chatId) {
    if (!input.titulo) throw new Error("Informe chatId ou titulo");
    chatId = (await resolveChatByTitle(input.botId, input.titulo)).chatId;
  }
  const det = await prisma.detectedChat.findUnique({ where: { botId_chatId: { botId: input.botId, chatId } } });
  if (!det) throw new Error("O bot ainda não foi detectado nesse canal: adicione o bot como administrador e veja listar_chats_detectados");
  if (det.botStatus !== "administrator" && det.botStatus !== "creator") throw new Error("O bot não é administrador desse canal");
  if (!det.canInviteUsers) throw new Error('Falta ligar "convidar usuários" (Invite Users) para o bot nesse canal: sem isso ele não entrega o acesso');
  if ((await vaultChatIdSet()).has(chatId)) throw new Error("Esse canal é cofre de mídias: não pode ser canal de venda");

  const canal = await prisma.channel.upsert({
    where: { botId_chatId: { botId: input.botId, chatId } },
    update: { title: det.title, type: det.type, isActive: true },
    create: { botId: input.botId, chatId, title: det.title, type: det.type },
  });
  await prisma.auditLog.create({
    data: { botId: input.botId, action: "channel.linked", meta: JSON.stringify({ channelId: canal.id, chatId, via: "mcp" }) },
  });
  return { ok: true, canal: { id: canal.id, titulo: canal.title, chatId: canal.chatId, botId: canal.botId } };
}

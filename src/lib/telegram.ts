import { Bot as GrammyBot, InlineKeyboard, InputFile } from "grammy";
import { decrypt } from "./crypto";

export function createTelegramClient(tokenEnc: string) {
  return new GrammyBot(decrypt(tokenEnc));
}

export async function validateBotToken(token: string) {
  const bot = new GrammyBot(token);
  const me = await bot.api.getMe();
  return me;
}

export async function setBotWebhook(tokenEnc: string, url: string, secret: string) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.setWebhook(url, {
    secret_token: secret,
    drop_pending_updates: true,
    allowed_updates: [...ALLOWED_UPDATES],
  });
}

/** Updates que o webhook precisa receber (message_reaction_count = reações dos posts para os insights). */
export const ALLOWED_UPDATES = [
  "message",
  "channel_post",
  "callback_query",
  "chat_join_request",
  "chat_member",
  "message_reaction_count",
  "my_chat_member",
  // x1: bot conectado a uma conta pessoal (Telegram Business)
  "business_connection",
  "business_message",
] as const;

/**
 * Regrava o webhook mantendo a MESMA URL que está no Telegram, só atualizando allowed_updates.
 * Só mexe se a URL atual é a rota deste bot (/api/webhooks/telegram/<botId>). confirmar=false = só mostra.
 */
export async function refreshWebhookUpdates(
  bot: { id: string; tokenEnc: string; webhookSecret: string },
  confirmar: boolean,
) {
  const tg = createTelegramClient(bot.tokenEnc);
  const info = await tg.api.getWebhookInfo();
  const antes = info.allowed_updates || [];
  const faltando = ALLOWED_UPDATES.filter((u) => !antes.includes(u));
  if (!info.url) return { status: "sem_webhook" as const, antes, faltando };
  const u = new URL(info.url);
  if (u.pathname !== `/api/webhooks/telegram/${bot.id}`) {
    return { status: "url_diferente" as const, host: u.host, antes, faltando };
  }
  if (!faltando.length) return { status: "ja_ok" as const, host: u.host, antes, faltando };
  if (!confirmar) return { status: "preview" as const, host: u.host, antes, faltando };
  await tg.api.setWebhook(info.url, {
    secret_token: bot.webhookSecret,
    drop_pending_updates: false,
    allowed_updates: [...new Set([...antes, ...ALLOWED_UPDATES])] as typeof ALLOWED_UPDATES[number][],
  });
  const depois = (await tg.api.getWebhookInfo()).allowed_updates || [];
  return { status: "atualizado" as const, host: u.host, antes, depois };
}

/** Troca a foto do canal/grupo. O bot precisa ser admin com "Alterar dados do canal". */
export async function setChannelPhoto(tokenEnc: string, chatId: string, jpeg: Uint8Array) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.setChatPhoto(chatId, new InputFile(jpeg, "photo.jpg"));
}

/** Troca a foto de perfil do próprio bot (precisa ser JPG). */
export async function setBotProfilePhoto(tokenEnc: string, jpeg: Uint8Array) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.setMyProfilePhoto({ type: "static", photo: new InputFile(jpeg, "photo.jpg") });
}

/** Foto de perfil atual do bot, ou null se ele não tem. `id` muda quando a foto muda. */
export async function getBotProfilePhoto(tokenEnc: string) {
  const { api } = createTelegramClient(tokenEnc);
  const me = await api.getMe();
  const { photos } = await api.getUserProfilePhotos(me.id, { limit: 1 });
  // tamanhos do menor para o maior: o primeiro com 320px já basta para o avatar
  const tamanhos = photos[0];
  if (!tamanhos?.length) return null;
  const foto = tamanhos.find((t) => t.width >= 320) ?? tamanhos[tamanhos.length - 1];
  return {
    id: foto.file_unique_id,
    baixar: async () => {
      const { file_path } = await api.getFile(foto.file_id);
      if (!file_path) throw new Error("Telegram não devolveu o arquivo");
      const r = await fetch(`https://api.telegram.org/file/bot${decrypt(tokenEnc)}/${file_path}`);
      if (!r.ok) throw new Error(`Telegram respondeu ${r.status} ao baixar a foto`);
      return r.arrayBuffer();
    },
  };
}

/** Foto atual do canal, ou null se ele não tem. `id` muda quando a foto muda. */
export async function getChannelPhoto(tokenEnc: string, chatId: string) {
  const { api } = createTelegramClient(tokenEnc);
  const { photo } = await api.getChat(chatId);
  if (!photo) return null;
  return {
    id: photo.small_file_unique_id,
    baixar: async () => {
      const { file_path } = await api.getFile(photo.small_file_id);
      if (!file_path) throw new Error("Telegram não devolveu o arquivo");
      const r = await fetch(`https://api.telegram.org/file/bot${decrypt(tokenEnc)}/${file_path}`);
      if (!r.ok) throw new Error(`Telegram respondeu ${r.status} ao baixar a foto`);
      return r.arrayBuffer();
    },
  };
}

/** Troca o nome de exibição do bot no Telegram (o que aparece no topo da conversa). */
export async function setBotDisplayName(tokenEnc: string, name: string) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.setMyName(name);
}

/** Nome de exibição atual do bot no Telegram. */
export async function getBotDisplayName(tokenEnc: string) {
  const bot = createTelegramClient(tokenEnc);
  const me = await bot.api.getMe();
  return me.first_name;
}

export async function deleteBotWebhook(tokenEnc: string) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.deleteWebhook({ drop_pending_updates: false });
}

export async function getWebhookInfo(tokenEnc: string) {
  const bot = createTelegramClient(tokenEnc);
  return bot.api.getWebhookInfo();
}

export async function createChannelInvite(
  tokenEnc: string,
  chatId: string,
  opts?: { name?: string; memberLimit?: number; expireDate?: number },
) {
  const bot = createTelegramClient(tokenEnc);
  return bot.api.createChatInviteLink(chatId, {
    name: opts?.name,
    member_limit: opts?.memberLimit,
    expire_date: opts?.expireDate,
    creates_join_request: false,
  });
}

export async function kickMember(tokenEnc: string, chatId: string, userId: number) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.banChatMember(chatId, userId);
  await bot.api.unbanChatMember(chatId, userId);
}

export async function approveJoinRequest(
  tokenEnc: string,
  chatId: string,
  userId: number,
) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.approveChatJoinRequest(chatId, userId);
}

export async function declineJoinRequest(
  tokenEnc: string,
  chatId: string,
  userId: number,
) {
  const bot = createTelegramClient(tokenEnc);
  await bot.api.declineChatJoinRequest(chatId, userId);
}

export async function getChat(tokenEnc: string, chatId: string) {
  const bot = createTelegramClient(tokenEnc);
  return bot.api.getChat(chatId);
}

export async function getChatMemberCount(tokenEnc: string, chatId: string) {
  const bot = createTelegramClient(tokenEnc);
  return bot.api.getChatMemberCount(chatId);
}

export function startKeyboard(appUrl: string) {
  return new InlineKeyboard().url("Obter acesso", `${appUrl}/acesso`);
}

export { InlineKeyboard };

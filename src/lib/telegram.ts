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
    allowed_updates: [
      "message",
      "channel_post",
      "callback_query",
      "chat_join_request",
      "chat_member",
      "my_chat_member",
    ],
  });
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

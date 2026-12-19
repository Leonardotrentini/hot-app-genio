/**
 * Cópia pequena e capa de vídeos grandes, só para a prévia do painel: o Bot API não deixa baixar acima de 20 MB.
 * Fica num bucket PRIVADO; o painel logado recebe uma URL assinada de curta duração.
 */
export const PREVIA_BUCKET = "biblioteca-previas";
const caminho = (mediaId: string) => `${mediaId}.mp4`;

async function storage() {
  const { createAdminClient } = await import("@/utils/supabase/admin");
  return createAdminClient().storage;
}

async function garantirBucket() {
  const st = await storage();
  const { data: bucket } = await st.getBucket(PREVIA_BUCKET);
  if (bucket) return;
  const { error } = await st.createBucket(PREVIA_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw new Error(`Supabase: ${error.message}`);
}

/** URL assinada para o navegador gravar a cópia. */
export async function assinarEnvioPrevia(mediaId: string) {
  await garantirBucket();
  const st = await storage();
  const { data, error } = await st.from(PREVIA_BUCKET).createSignedUploadUrl(caminho(mediaId), { upsert: true });
  if (error || !data) throw new Error(`Supabase: ${error?.message || "falha ao assinar envio"}`);
  return { bucket: PREVIA_BUCKET, path: data.path, token: data.token };
}

/** Link temporário da cópia, ou null se ela não existe. */
export async function linkDaPrevia(mediaId: string) {
  try {
    const { data } = await (await storage()).from(PREVIA_BUCKET).createSignedUrl(caminho(mediaId), 3600);
    return data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/** Mídia excluída: apaga a cópia também. */
export async function removerPrevias(mediaIds: string[]) {
  if (!mediaIds.length) return;
  try {
    await (await storage()).from(PREVIA_BUCKET).remove(mediaIds.flatMap((id) => [caminho(id), caminhoCapa(id)]));
  } catch {
    // sobra um arquivo pequeno e privado: não impede a exclusão
  }
}

const caminhoCapa = (mediaId: string) => `${mediaId}.jpg`;

/**
 * Link temporário da capa do vídeo, ou null se o Telegram não tem uma.
 * O Telegram só mostra a capa numa mensagem: na 1ª vez o vídeo é reenviado ao cofre (sem aviso), a mensagem é
 * apagada em seguida e a capa fica guardada no bucket privado.
 */
export async function capaDoVideo(mediaId: string): Promise<string | null> {
  const bucket = (await storage()).from(PREVIA_BUCKET);
  const guardada = async () => (await bucket.createSignedUrl(caminhoCapa(mediaId), 3600)).data?.signedUrl ?? null;
  const pronta = await guardada();
  if (pronta) return pronta;

  const { prisma } = await import("@/lib/prisma");
  const media = await prisma.media.findUnique({
    where: { id: mediaId },
    select: { tipo: true, telegramFileId: true, bot: { select: { tokenEnc: true, vaultChatId: true } } },
  });
  if (media?.tipo !== "video" || !media.telegramFileId || !media.bot.vaultChatId) return null;

  const { createTelegramClient } = await import("@/lib/telegram");
  const { decrypt } = await import("@/lib/crypto");
  const { api } = createTelegramClient(media.bot.tokenEnc);
  const cofre = media.bot.vaultChatId;
  const msg = await api.sendVideo(cofre, media.telegramFileId, { disable_notification: true });
  await api.deleteMessage(cofre, msg.message_id).catch((e) => console.error("[capa] mensagem ficou no cofre", mediaId, e instanceof Error ? e.message : ""));
  const capa = msg.video?.thumbnail;
  if (!capa) return null;

  const { file_path } = await api.getFile(capa.file_id);
  const res = await fetch(`https://api.telegram.org/file/bot${decrypt(media.bot.tokenEnc)}/${file_path}`);
  if (!res.ok) throw new Error(`Telegram: capa ${res.status}`);
  await garantirBucket();
  const { error } = await bucket.upload(caminhoCapa(mediaId), await res.arrayBuffer(), { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return guardada();
}

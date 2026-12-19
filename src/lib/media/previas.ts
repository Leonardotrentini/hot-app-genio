/**
 * Cópia pequena de vídeos grandes, só para a prévia do painel: o Bot API não deixa baixar acima de 20 MB.
 * Fica num bucket PRIVADO; o painel logado recebe uma URL assinada de curta duração.
 */
export const PREVIA_BUCKET = "biblioteca-previas";
const caminho = (mediaId: string) => `${mediaId}.mp4`;

async function storage() {
  const { createAdminClient } = await import("@/utils/supabase/admin");
  return createAdminClient().storage;
}

/** URL assinada para o navegador gravar a cópia. */
export async function assinarEnvioPrevia(mediaId: string) {
  const st = await storage();
  const { data: bucket } = await st.getBucket(PREVIA_BUCKET);
  if (!bucket) {
    const { error } = await st.createBucket(PREVIA_BUCKET, { public: false });
    if (error && !/already exists/i.test(error.message)) throw new Error(`Supabase: ${error.message}`);
  }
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
    await (await storage()).from(PREVIA_BUCKET).remove(mediaIds.map(caminho));
  } catch {
    // sobra um arquivo pequeno e privado: não impede a exclusão
  }
}

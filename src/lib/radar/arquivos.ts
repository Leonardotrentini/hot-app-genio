/** Fotos e prints do RADAR: bucket PRIVADO. O painel logado recebe links assinados de 1 hora. */
export const RADAR_BUCKET = "radar";
const VALIDADE_S = 3600;

async function storage() {
  const { createAdminClient } = await import("@/utils/supabase/admin");
  return createAdminClient().storage;
}

let pronto = false;
async function garantirBucket() {
  if (pronto) return;
  const st = await storage();
  const { data } = await st.getBucket(RADAR_BUCKET);
  if (!data) {
    const { error } = await st.createBucket(RADAR_BUCKET, { public: false });
    if (error && !/already exists/i.test(error.message)) throw new Error(`Supabase: ${error.message}`);
  }
  pronto = true;
}

/** Guarda um JPG e devolve o caminho no bucket. */
export async function guardarJpeg(operacaoId: string, tipo: "foto" | "print", jpeg: Uint8Array) {
  await garantirBucket();
  const path = `${operacaoId}/${tipo}-${crypto.randomUUID()}.jpg`;
  const { error } = await (await storage()).from(RADAR_BUCKET).upload(path, jpeg, { contentType: "image/jpeg" });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return path;
}

export async function apagarArquivos(paths: string[]) {
  if (!paths.length) return;
  try {
    const { error } = await (await storage()).from(RADAR_BUCKET).remove(paths);
    if (error) throw error;
  } catch (e) {
    console.error("[radar] arquivo não apagado", e instanceof Error ? e.message : "erro");
  }
}

/** caminho → link temporário. Falha no Storage não derruba a tela: só some a imagem. */
export async function linksTemporarios(paths: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  if (!paths.length) return mapa;
  try {
    const { data, error } = await (await storage()).from(RADAR_BUCKET).createSignedUrls(paths, VALIDADE_S);
    if (error) throw error;
    for (const d of data) if (d.path && d.signedUrl) mapa.set(d.path, d.signedUrl);
  } catch (e) {
    console.error("[radar] links das imagens", e instanceof Error ? e.message : "erro");
  }
  return mapa;
}

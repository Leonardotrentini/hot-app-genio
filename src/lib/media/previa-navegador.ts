/** Navegador: prévia dos vídeos que o Telegram não deixa baixar de volta (acima de 20 MB). */
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";
import { copiaParaPrevia } from "./comprimir-navegador";

const LIMITE_TELEGRAM = 20 * 1024 * 1024;

/** Vídeos enviados nesta aba: aparecem na hora, direto da memória. */
const locais = new Map<string, string>();
export const previaLocal = (mediaId: string) => locais.get(mediaId);

let fila: Promise<unknown> = Promise.resolve();

/** Mostra o vídeo já nesta aba e, em segundo plano, guarda uma cópia pequena para as próximas visitas. */
export function guardarPrevia(mediaId: string, file: File, opts: { sempre?: boolean } = {}): Promise<boolean> {
  const antiga = locais.get(mediaId);
  if (antiga) URL.revokeObjectURL(antiga);
  locais.set(mediaId, URL.createObjectURL(file));
  if (file.size <= LIMITE_TELEGRAM && !opts.sempre) return Promise.resolve(true);
  // uma por vez: cada cópia usa o codificador de vídeo
  const tarefa = fila.then(async () => {
    try {
      const copia = await copiaParaPrevia(file);
      const r = await fetch(`/api/media/${mediaId}/previa`, { method: "POST" });
      if (!r.ok) return false;
      const d = (await r.json()) as { bucket: string; path: string; token: string };
      const { error } = await createSupabaseBrowser()
        .storage.from(d.bucket)
        .uploadToSignedUrl(d.path, d.token, copia, { contentType: "video/mp4", upsert: true });
      return !error;
    } catch {
      return false;
    }
  });
  fila = tarefa;
  return tarefa;
}

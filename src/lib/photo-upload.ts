import { GrammyError } from "grammy";

/** Limite folgado: o painel já reduz a foto para 640x640 JPG antes de enviar. */
const MAX_BYTES = 4 * 1024 * 1024;

/** Lê o campo "file" (JPG) de um multipart/form-data. Retorna erro amigável se inválido. */
export async function readJpegFromForm(
  req: Request,
): Promise<{ jpeg: Uint8Array } | { error: string }> {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return { error: "Envie uma imagem" };
  if (!file.size || file.size > MAX_BYTES) return { error: "Imagem vazia ou maior que 4MB" };
  if (file.type !== "image/jpeg") return { error: "A foto precisa ser JPG" };
  return { jpeg: new Uint8Array(await file.arrayBuffer()) };
}

/** Traduz os erros mais comuns do Telegram ao trocar foto. */
export function telegramPhotoError(e: unknown) {
  if (e instanceof GrammyError) {
    const d = e.description.toLowerCase();
    if (d.includes("not enough rights") || d.includes("chat_admin_required")) {
      return "O bot não tem permissão para alterar dados do canal. No Telegram: canal → Administradores → bot → ative “Alterar dados do canal”.";
    }
    if (d.includes("photo_invalid_dimensions") || d.includes("image_process_failed")) {
      return "O Telegram não aceitou essa imagem. Tente outra foto (JPG/PNG).";
    }
    return `Telegram: ${e.description}`;
  }
  return e instanceof Error ? e.message : "Falha ao trocar a foto";
}

/** Navegador: envia UM arquivo do computador para o cofre do bot e espera ficar pronto (mesma fila da Biblioteca). */
import { guardarPrevia } from "./previa-navegador";
import { comprimirSePreciso, ehVideo } from "./comprimir-navegador";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";

/** Pasta da Biblioteca onde ficam os arquivos enviados um a um. */
export const PASTA_AVULSAS = "avulsas";
const ESPERA_MAX_MS = 5 * 60_000;

export type MidiaEnviada = { id: string; pasta: string; nome: string; tipo: string; ordem: number };
/** pct só em "comprimindo" */
export type FaseEnvio = { fase: "comprimindo" | "subindo" | "cofre"; pct?: number };
type Item = MidiaEnviada & { status: string; erro?: string | null };

async function post(url: string, body?: unknown) {
  const r = await fetch(url, {
    method: "POST",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Falha no envio");
  return d;
}

export async function enviarUmaMidia(
  botId: string,
  original: File,
  onFase: (f: FaseEnvio) => void,
  pausaMs = 2000,
): Promise<MidiaEnviada> {
  const file = await comprimirSePreciso(original, (pct) => onFase({ fase: "comprimindo", pct }));
  onFase({ fase: "subindo" });
  const inicio = await post("/api/media/uploads", {
    botId,
    pasta: PASTA_AVULSAS,
    files: [{ name: file.name, size: file.size, mime: file.type || undefined }],
  });
  const item = inicio.itens[0] as { id: string; path: string; token: string } | undefined;
  if (!item) throw new Error(`Arquivo recusado: ${inicio.recusados?.[0]?.motivo ?? "formato não aceito"}`);

  const { error } = await createSupabaseBrowser()
    .storage.from(inicio.bucket)
    .uploadToSignedUrl(item.path, item.token, file, { contentType: file.type || undefined, upsert: false })
    .catch((e: unknown) => ({ error: e instanceof Error ? e : new Error("conexão caiu") }));
  await post("/api/media/uploads/finish", {
    botId,
    jobId: inicio.jobId,
    ok: error ? [] : [item.id],
    falhou: error ? [{ id: item.id, erro: error.message.slice(0, 300) }] : [],
  });
  if (error) throw new Error(`Falha ao subir o arquivo: ${error.message}`);

  onFase({ fase: "cofre" });
  const limite = Date.now() + ESPERA_MAX_MS;
  while (Date.now() < limite) {
    // falha passageira aqui não perde o arquivo: ele já está na fila (o cron também processa)
    await post(`/api/media/process?jobId=${encodeURIComponent(inicio.jobId)}`).catch(() => undefined);
    const r = await fetch(`/api/media?botId=${encodeURIComponent(botId)}&pasta=${PASTA_AVULSAS}`).catch(() => null);
    const lista = r?.ok ? ((await r.json()).itens as Item[]) : [];
    const m = lista.find((x) => x.id === item.id);
    // o painel não consegue baixar vídeo grande do Telegram: a prévia é guardada agora, sem segurar o envio
    if (m?.status === "ready" && ehVideo(file)) void guardarPrevia(m.id, file);
    if (m?.status === "ready") return { id: m.id, pasta: m.pasta, nome: m.nome, tipo: m.tipo, ordem: m.ordem };
    if (m?.status === "error") throw new Error(m.erro || "O Telegram não aceitou o arquivo");
    await new Promise((ok) => setTimeout(ok, pausaMs));
  }
  throw new Error("O arquivo ainda está indo para o cofre. Daqui a pouco ele aparece na lista de mídias (recarregue a página).");
}

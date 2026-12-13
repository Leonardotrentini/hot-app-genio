/**
 * Worker de compressão (Railway / Docker com ffmpeg).
 * Uso: npx tsx worker/index.ts            (loop contínuo)
 *      npx tsx worker/index.ts --once     (processa o que houver e sai)
 * Variáveis: ver worker/README.md. Nunca loga tokens, chaves ou URLs de download.
 */
import { spawnSync } from "node:child_process";
import { WorkerConfigError, closeFinishedJobs, processOneCompress, releaseStale } from "@/lib/media/worker";
import { prisma } from "@/lib/prisma";

const once = process.argv.includes("--once");
const pollMs = Math.max(5, Number(process.env.WORKER_POLL_SECONDS || 15)) * 1000;
const workRoot = process.env.WORKER_TMP_DIR || undefined;
const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);

let stopping = false;
process.on("SIGTERM", () => {
  stopping = true;
  log("SIGTERM: termino o item atual e saio (item interrompido volta para a fila em 30 min)");
});

async function main() {
  const ff = spawnSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { encoding: "utf8" });
  if (ff.status !== 0) throw new Error("ffmpeg não encontrado (instale ou defina FFMPEG_PATH)");
  log(`worker iniciado · ${ff.stdout.split("\n")[0]} · ${process.env.TELEGRAM_LOCAL_API_URL ? "Local Bot API (sem compressão até 2 GB)" : "Bot API oficial (comprime > 49 MB)"}`);

  while (!stopping) {
    await releaseStale().catch((e) => log(`releaseStale: ${e instanceof Error ? e.message : e}`));
    let worked = false;
    try {
      while (!stopping && (await processOneCompress({ workRoot, log }))) worked = true;
    } catch (e) {
      if (!(e instanceof WorkerConfigError)) throw e;
      if (once) break;
      // falta variável (ex.: chave do Drive): espera mais antes de tentar de novo
      await new Promise((r) => setTimeout(r, Math.max(pollMs, 60_000)));
    }
    if (worked) await closeFinishedJobs().catch(() => undefined);
    if (once) break;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  await prisma.$disconnect();
}

main().catch(async (e) => {
  log(`erro fatal: ${e instanceof Error ? e.message : e}`);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});

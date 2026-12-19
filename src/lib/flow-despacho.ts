/**
 * Envio das etapas do fluxo no horário certo.
 * - logo depois de agendar, um after() espera e manda as etapas com atraso em segundos;
 * - o cron de 1 minuto olha um pouco à frente e espera o horário exato das outras.
 * Cada envio é reservado no banco (processFollowUp), então after e crons nunca mandam a mesma etapa duas vezes.
 */
import { after } from "next/server";
import { prisma } from "./prisma";
import { processFollowUp } from "./followups";

/** Até quanto tempo à frente o after() do agendamento espera. */
export const JANELA_AFTER_MS = 90_000;
/** Quanto o cron de 1 minuto olha à frente. */
export const JANELA_CRON_MS = 50_000;
/** Envios ao mesmo tempo (pessoas diferentes). */
const PARALELO = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Manda as etapas que vencem dentro da janela, cada uma no seu horário e em ordem para cada pessoa. */
export async function despacharEtapas(opts: { janelaMs: number; lead?: { botId: string; telegramUserId: string }; limite?: number }) {
  const inicio = Date.now();
  // depois disso não começa envio novo: o que sobrar fica para a próxima rodada
  const prazo = inicio + opts.janelaMs + 25_000;
  const rows = await prisma.followUp.findMany({
    where: { type: "flow_v2", status: "pending", runAt: { lte: new Date(inicio + opts.janelaMs) }, ...(opts.lead ?? {}) },
    orderBy: { runAt: "asc" },
    take: opts.limite ?? 200,
    select: { id: true, runAt: true, botId: true, telegramUserId: true },
  });
  const porLead = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.botId}:${r.telegramUserId}`;
    porLead.set(k, [...(porLead.get(k) ?? []), r]);
  }

  let livres = PARALELO;
  const espera: (() => void)[] = [];
  const entrar = async () => {
    if (livres > 0) livres -= 1;
    else await new Promise<void>((ok) => espera.push(ok));
  };
  const sair = () => {
    const proximo = espera.shift();
    if (proximo) proximo();
    else livres += 1;
  };

  let sent = 0;
  await Promise.all(
    [...porLead.values()].map(async (fila) => {
      for (const r of fila) {
        const falta = r.runAt.getTime() - Date.now();
        if (falta > 0) await sleep(falta);
        await entrar();
        try {
          if (Date.now() > prazo) return;
          if ((await processFollowUp(r.id)) === "sent") sent += 1;
        } catch (e) {
          console.error("[fluxo] envio", r.id, e instanceof Error ? e.message : "erro");
        } finally {
          sair();
        }
      }
    }),
  );
  return { previstas: rows.length, sent };
}

/** Depois de agendar: fica de prontidão para as etapas em segundos desta pessoa. Nunca lança erro. */
export function despacharDepois(lead: { botId: string; telegramUserId: string }) {
  try {
    after(() => despacharEtapas({ janelaMs: JANELA_AFTER_MS, lead }).catch((e) => console.error("[fluxo] despacho", e)));
  } catch {
    // fora de uma requisição (testes/scripts): o cron cuida
  }
}

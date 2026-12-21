/**
 * Travas curtas no banco (tabela travas): valem entre instâncias da Vercel, ao contrário da memória.
 * Melhor esforço: se o banco falhar, segue como se tivesse pegado, para nunca deixar o lead sem resposta.
 */
import { after } from "next/server";
import { prisma } from "./prisma";

/** Pega a trava de forma atômica. false = outro processo está com ela e ainda não venceu. */
export async function pegarTrava(id: string, ttlMs: number) {
  const agora = new Date();
  const expiresAt = new Date(agora.getTime() + ttlMs);
  try {
    const n = await prisma.$executeRaw`
      INSERT INTO "travas" ("id", "expiresAt") VALUES (${id}, ${expiresAt})
      ON CONFLICT ("id") DO UPDATE SET "expiresAt" = EXCLUDED."expiresAt" WHERE "travas"."expiresAt" <= ${agora}`;
    return n !== 0;
  } catch (e) {
    console.error("[travas] pegar", e instanceof Error ? e.message : e);
    return true;
  }
}

export async function soltarTrava(id: string) {
  try {
    await prisma.trava.deleteMany({ where: { id } });
  } catch (e) {
    console.error("[travas] soltar", e instanceof Error ? e.message : e);
  }
}

/** Cron: tira as vencidas. */
export async function limparTravas() {
  return (await prisma.trava.deleteMany({ where: { expiresAt: { lte: new Date() } } })).count;
}

/** Roda depois da resposta (after do Next). Fora de uma requisição (testes/scripts), roda na hora. */
export async function depoisDaResposta(fn: () => Promise<unknown>) {
  const seguro = async () => {
    try {
      await fn();
    } catch (e) {
      console.error("[depois]", e instanceof Error ? e.message : e);
    }
  };
  try {
    after(seguro);
  } catch {
    await seguro();
  }
}

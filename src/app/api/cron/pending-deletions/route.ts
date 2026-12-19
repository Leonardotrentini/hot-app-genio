import { NextResponse } from "next/server";
import { despacharEtapas, JANELA_CRON_MS } from "@/lib/flow-despacho";
import { processarApagamentosVencidos } from "@/lib/pending-deletions";

export const maxDuration = 120;

/** Cron de 1 minuto: apaga as mídias vencidas que o after() não apagou e manda as etapas do fluxo no horário. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const erro = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });
  const [apagadas, etapas] = await Promise.all([
    processarApagamentosVencidos().catch(erro),
    despacharEtapas({ janelaMs: JANELA_CRON_MS }).catch(erro),
  ]);
  return NextResponse.json({ ok: !("error" in apagadas) && !("error" in etapas), ...apagadas, etapas });
}

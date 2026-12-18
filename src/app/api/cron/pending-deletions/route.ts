import { NextResponse } from "next/server";
import { processarApagamentosVencidos } from "@/lib/pending-deletions";

export const maxDuration = 60;

/** Cron de 1 minuto: apaga as mídias com "apagar após X segundos" que o after() não apagou. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const r = await processarApagamentosVencidos();
  return NextResponse.json({ ok: true, ...r });
}

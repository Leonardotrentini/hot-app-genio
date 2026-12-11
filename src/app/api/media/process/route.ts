import { NextResponse } from "next/server";
import { importStatus, processMediaQueue } from "@/lib/media/library";

export const maxDuration = 60;

/** Processa a fila agora (o cron também processa a cada 5 min). */
export async function POST(req: Request) {
  const jobId = new URL(req.url).searchParams.get("jobId") || undefined;
  const r = await processMediaQueue({ budgetMs: 45_000, jobId });
  return NextResponse.json({ ...r, ...(jobId ? { status: await importStatus(jobId) } : {}) });
}

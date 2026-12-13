import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/** Últimos envios + resumo de 7 dias por evento. */
export async function GET() {
  const desde = new Date(Date.now() - 7 * 86400_000);
  const [logs, resumo, cliques, cliquesLigados] = await Promise.all([
    prisma.trackingLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.trackingLog.groupBy({
      by: ["evento", "ok"],
      where: { createdAt: { gte: desde }, destino: "capi" },
      _count: true,
    }),
    prisma.trackingClick.count({ where: { createdAt: { gte: desde } } }),
    prisma.trackingClick.count({ where: { createdAt: { gte: desde }, telegramUserId: { not: null } } }),
  ]);
  return NextResponse.json({ logs, resumo, cliques, cliquesLigados });
}

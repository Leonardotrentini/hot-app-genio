import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resumoCliques, resumoEventos, resumoPorAnuncio, saudePixels } from "@/lib/tracking-resumo";

/** Últimos envios + resumo de 7 dias por evento e por anúncio. */
export async function GET() {
  const desde = new Date(Date.now() - 7 * 86400_000);
  const [logs, resumo, cliques, anuncios, saude] = await Promise.all([
    prisma.trackingLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    resumoEventos(desde),
    resumoCliques(desde),
    resumoPorAnuncio(desde),
    saudePixels(),
  ]);
  return NextResponse.json({ logs, resumo, cliques, anuncios, saude });
}

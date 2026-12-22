import { NextResponse } from "next/server";
import { leadsDoPainel } from "@/lib/flow-insights";
import { botsDoPedido, filtroDoPainel } from "../filtro";

/** GET /api/flow-insights/leads?<mesmo filtro da página>&lista=status:bloqueou | sairam:<etapa> | … (ver filtrarJornadas) */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const botIds = await botsDoPedido(req);
    if (!botIds.length) return NextResponse.json({ error: "Nenhum bot nesta modelo" }, { status: 404 });
    return NextResponse.json(await leadsDoPainel({ botIds, ...filtroDoPainel(q), lista: q.get("lista") || "todos" }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}

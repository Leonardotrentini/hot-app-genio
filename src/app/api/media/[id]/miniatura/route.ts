import { NextResponse } from "next/server";
import { capaDoVideo } from "@/lib/media/previas";

type Ctx = { params: Promise<{ id: string }> };
export const maxDuration = 60;

/** Capa (imagem parada) de um vídeo da biblioteca: para os que o Telegram não deixa baixar. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const r = await capaDoVideo(id).catch((e) => {
    console.error("[media/miniatura]", id, e instanceof Error ? e.message : "erro");
    return "falhou" as const;
  });
  if (r === "falhou") return NextResponse.json({ error: "Falha ao buscar a capa" }, { status: 502 });
  // sem capa: guarda a resposta para não pedir de novo a cada passada do mouse
  if (!r) return NextResponse.json({ error: "Vídeo sem capa" }, { status: 404, headers: { "Cache-Control": "private, max-age=3600" } });
  return NextResponse.redirect(r, { status: 302, headers: { "Cache-Control": "private, max-age=1800" } });
}

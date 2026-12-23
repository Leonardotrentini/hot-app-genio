import { readJpegFromForm } from "@/lib/photo-upload";
import { comUsuario } from "@/lib/radar/http";
import { RadarErro, salvarFoto } from "@/lib/radar/operacoes";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Troca a foto de perfil (multipart: file = JPG). */
export async function POST(req: Request, ctx: Ctx) {
  return comUsuario(async () => {
    const lido = await readJpegFromForm(req);
    if ("error" in lido) throw new RadarErro(lido.error);
    await salvarFoto((await ctx.params).id, lido.jpeg);
  });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  return comUsuario(async () => salvarFoto((await ctx.params).id, null));
}

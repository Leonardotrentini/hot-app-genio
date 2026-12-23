import { z } from "zod";
import { readJpegFromForm } from "@/lib/photo-upload";
import { comUsuario, lerCorpo } from "@/lib/radar/http";
import { adicionarPrint, RadarErro, removerPrint } from "@/lib/radar/operacoes";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Um print por chamada (multipart: file = JPG). */
export async function POST(req: Request, ctx: Ctx) {
  return comUsuario(async () => {
    const lido = await readJpegFromForm(req);
    if ("error" in lido) throw new RadarErro(lido.error);
    await adicionarPrint((await ctx.params).id, lido.jpeg);
  }, 201);
}

export async function DELETE(req: Request, ctx: Ctx) {
  return comUsuario(async () => {
    const { path } = await lerCorpo(req, z.strictObject({ path: z.string().min(1) }));
    await removerPrint((await ctx.params).id, path);
  });
}

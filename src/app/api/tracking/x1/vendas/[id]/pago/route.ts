import { NextResponse } from "next/server";
import { marcarPagoX1 } from "@/lib/x1";

type Ctx = { params: Promise<{ id: string }> };

/** Marca o PIX do x1 como pago e dispara a compra (uma vez só). */
export async function POST(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return NextResponse.json({ ok: true, mudou: await marcarPagoX1(id) });
}

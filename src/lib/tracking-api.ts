import { z } from "zod";

export const pixelSchema = z.object({
  nome: z.string().min(1).max(80),
  pixelId: z.string().regex(/^\d{5,25}$/, "Pixel ID só com números"),
  token: z.string().min(20).max(500).optional(),
  testEventCode: z.string().max(40).nullable().optional(),
  modeloId: z.string().nullable().optional(),
  ativo: z.boolean().optional(),
  evStart: z.string().min(1).max(60).optional(),
  evEntrou: z.string().min(1).max(60).optional(),
  evX1: z.string().min(1).max(60).optional(),
  evPix: z.string().min(1).max(60).optional(),
  evCompra: z.string().min(1).max(60).optional(),
  webhookUrl: z.string().url().nullable().optional().or(z.literal("")),
});

/** Nunca devolve o token, só se ele existe. */
export function semToken<T extends { tokenEnc: string }>(p: T) {
  const { tokenEnc, ...rest } = p;
  return { ...rest, temToken: Boolean(tokenEnc) };
}


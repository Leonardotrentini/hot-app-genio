import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET() {
  return NextResponse.json(await prisma.smartLink.findMany({ orderBy: { createdAt: "desc" } }));
}

const schema = z.object({
  name: z.string().min(1),
  slug: z.string().min(2).regex(/^[A-Za-z0-9_-]+$/, "Slug só com letras, números, - e _"),
  botId: z.string().optional().nullable(),
  distribution: z.string().default("priority"),
  source: z.string().default("facebook"),
  botIdsJson: z.string().default("[]"),
  protectOrigin: z.boolean().optional(),
  blockDesktop: z.boolean().optional(),
  channelId: z.string().optional().nullable(),
  x1AccountId: z.string().nullable().optional(),
  trackingPixelId: z.string().optional().nullable(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    const link = await prisma.smartLink.create({ data: parsed.data });
    return NextResponse.json(link);
  } catch {
    return NextResponse.json({ error: "Slug já existe" }, { status: 400 });
  }
}

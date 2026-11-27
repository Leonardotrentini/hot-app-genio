import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET() {
  return NextResponse.json(await prisma.shop.findMany({ orderBy: { createdAt: "desc" } }));
}

const schema = z.object({
  internalName: z.string().min(1),
  publicName: z.string().min(1),
  bio: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  template: z.string().default("candy_pink"),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  return NextResponse.json(await prisma.shop.create({ data: parsed.data }));
}

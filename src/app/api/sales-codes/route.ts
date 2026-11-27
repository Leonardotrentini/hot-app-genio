import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET() {
  return NextResponse.json(await prisma.salesCode.findMany({ orderBy: { createdAt: "desc" } }));
}

const schema = z.object({
  code: z.string().min(2),
  name: z.string().optional().nullable(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    return NextResponse.json(await prisma.salesCode.create({ data: parsed.data }));
  } catch {
    return NextResponse.json({ error: "Código já existe" }, { status: 400 });
  }
}

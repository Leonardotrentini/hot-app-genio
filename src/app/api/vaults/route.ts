import { NextResponse } from "next/server";
import { vaultSummary } from "@/lib/vault";

/** Situação do cofre de cada bot (indicadores da página de bots). */
export async function GET() {
  return NextResponse.json(await vaultSummary());
}

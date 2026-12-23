import { comUsuario, lerCorpo } from "@/lib/radar/http";
import { criarOperacao, listarOperacoes } from "@/lib/radar/operacoes";
import { criarSchema } from "@/lib/radar/regras";

/** Todas as operações do RADAR com score. Filtros e ordem ficam na tela (src/lib/radar/filtros.ts). */
export async function GET() {
  return comUsuario(async () => ({ operacoes: await listarOperacoes() }));
}

export async function POST(req: Request) {
  return comUsuario(async (quem) => criarOperacao(await lerCorpo(req, criarSchema), quem), 201);
}

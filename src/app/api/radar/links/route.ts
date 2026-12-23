import { comUsuario } from "@/lib/radar/http";
import { linksDuplicados, RadarErro } from "@/lib/radar/operacoes";
import { normalizarUrl } from "@/lib/radar/regras";

/** ?url=...&ignorar=<operacaoId>: em quais outras operações este link já está. Não acessa o link. */
export async function GET(req: Request) {
  return comUsuario(async () => {
    const q = new URL(req.url).searchParams;
    let url: string;
    try {
      url = normalizarUrl(q.get("url") || "");
    } catch (e) {
      throw new RadarErro((e as Error).message);
    }
    return { url, duplicados: await linksDuplicados([url], q.get("ignorar") || undefined) };
  });
}

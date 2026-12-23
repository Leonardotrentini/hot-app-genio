"use client";

/** Peças pequenas do RADAR usadas na galeria, no kanban e na ficha. */
import { useState, type ReactNode } from "react";
import { Bot, Camera, Globe, Link2, Megaphone, Music2, Send, Share2, ShoppingCart, TrendingDown, TrendingUp } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import { pedirTexto, toast } from "@/components/feedback";
import type { MenuItem } from "@/components/overlays";
import { FAIXAS, PERGUNTA_TESTE, STATUS, STATUS_LABEL, TIPO_LINK_LABEL, type FaixaId, type Status, type TipoLink } from "@/lib/radar/config";
import type { Score, Tendencia } from "@/lib/radar/score";

export const inteiro = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
export const curto = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
export const dataBR = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** fetch com JSON e erro já em português. */
export async function api<T = unknown>(url: string, method = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch(url, {
    method,
    ...(body === undefined ? {} : form ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Não foi possível concluir. Tente de novo.");
  return d as T;
}
export const avisarErro = (e: unknown) => toast.error(e instanceof Error ? e.message : "Algo deu errado");

const TOM: Record<FaixaId, BadgeTone> = { prioridade: "success", observar: "warning", arquivar: "danger" };
const COR_TEXTO: Record<FaixaId, string> = { prioridade: "text-emerald-300", observar: "text-amber-300", arquivar: "text-red-300" };
const COR_BORDA: Record<FaixaId, string> = {
  prioridade: "border-emerald-400/30 bg-emerald-400/10",
  observar: "border-amber-400/30 bg-amber-400/10",
  arquivar: "border-red-400/30 bg-red-400/10",
};

export function FaixaBadge({ s }: { s: Score }) {
  if (!s.faixa) return <Badge>Sem score</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={TOM[s.faixa]} dot>
        {FAIXAS.find((f) => f.id === s.faixa)!.label}
      </Badge>
      {s.provisorio ? <Badge>Provisório</Badge> : null}
    </span>
  );
}

export function ScoreNumero({ s, grande = false }: { s: Score; grande?: boolean }) {
  const texto = s.score == null ? "—" : inteiro(s.score);
  return (
    <span
      title={s.score == null ? "Sem score" : `Score ${texto}, confiança ${inteiro(s.confianca)}%`}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl border font-semibold tracking-[-0.02em] tabular-nums ${
        grande ? "h-16 min-w-20 px-3 text-3xl" : "h-10 min-w-12 px-2 text-lg"
      } ${s.faixa ? `${COR_BORDA[s.faixa]} ${COR_TEXTO[s.faixa]}` : "border-line bg-white/[0.03] text-fg-3"}`}
    >
      {texto}
    </span>
  );
}

export function TendenciaTxt({ t }: { t: Tendencia | null }) {
  if (!t) return <span className="text-fg-4">—</span>;
  const v = t.variacao30d;
  const Icone = v < 0 ? TrendingDown : TrendingUp;
  return (
    <span
      title={`${t.origem}, em 30 dias`}
      className={`inline-flex items-center gap-1 tabular-nums ${v < 0 ? "text-red-300" : v > 0 ? "text-emerald-300" : "text-fg-2"}`}
    >
      <Icone className="h-3.5 w-3.5" aria-hidden />
      {v > 0 ? "+" : ""}
      {inteiro(v)}%
    </span>
  );
}

export function FotoOperacao({ nome, url, size = 48 }: { nome: string; url: string | null; size?: number }) {
  const [quebrou, setQuebrou] = useState<string | null>(null);
  const estilo = { width: size, height: size };
  if (url && quebrou !== url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" draggable={false} style={estilo} onError={() => setQuebrou(url)} className="shrink-0 rounded-full object-cover ring-1 ring-white/10" />
    );
  }
  return (
    <span
      aria-hidden
      style={{ ...estilo, fontSize: size * 0.4 }}
      className="flex shrink-0 items-center justify-center rounded-full bg-white/[0.06] font-medium text-fg-2 ring-1 ring-white/10"
    >
      {(nome.trim()[0] || "?").toUpperCase()}
    </span>
  );
}

const ICONES: Record<TipoLink, (cls: string) => ReactNode> = {
  INSTAGRAM: (c) => <Camera className={c} />,
  TIKTOK: (c) => <Music2 className={c} />,
  X: () => <span className="text-sm leading-none font-bold">X</span>,
  OUTRA_REDE: (c) => <Share2 className={c} />,
  LP: (c) => <Globe className={c} />,
  CANAL_TELEGRAM: (c) => <Send className={c} />,
  BOT: (c) => <Bot className={c} />,
  PAGINA_ANUNCIOS: (c) => <Megaphone className={c} />,
  CHECKOUT: (c) => <ShoppingCart className={c} />,
  OUTRO: (c) => <Link2 className={c} />,
};
export const iconeDoTipo = (t: TipoLink, cls = "h-4 w-4") => ICONES[t](cls);

/** Link externo do RADAR: sempre em aba nova e sem mandar referência. */
export function LinkExterno({ tipo, url, texto, extra }: { tipo: TipoLink; url: string; texto?: string; extra?: string | null }) {
  const rotulo = TIPO_LINK_LABEL[tipo];
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      draggable={false}
      aria-label={`Abrir ${rotulo}`}
      title={`${rotulo}: ${url}`}
      className={`inline-flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-white/[0.03] text-fg-2 transition-colors hover:bg-white/[0.08] hover:text-white ${
        texto ? "min-h-10 max-w-full px-3 py-1.5 text-sm" : "h-9 w-9"
      }`}
    >
      {iconeDoTipo(tipo)}
      {texto ? (
        <span className="min-w-0 text-left">
          <span className="block truncate">{texto}</span>
          {extra ? <span className="block truncate text-2xs text-fg-3">{extra}</span> : null}
        </span>
      ) : null}
    </a>
  );
}

/** Muda o status. Só TESTANDO pede a resposta antes. Devolve o que mudou, ou null se a pessoa desistiu ou deu erro. */
export async function mudarStatus(
  op: { id: string; nome: string; status: Status; vamosTestar: string | null },
  status: Status,
): Promise<{ status: Status; vamosTestar: string | null } | null> {
  if (status === op.status) return null;
  let vamosTestar = op.vamosTestar;
  if (status === "TESTANDO" && !vamosTestar?.trim()) {
    const resposta = await pedirTexto({
      titulo: PERGUNTA_TESTE,
      descricao: `Responda para mover ${op.nome} para Testando.`,
      multilinha: true,
      acao: "Mover para Testando",
    });
    if (resposta == null) return null;
    if (!resposta.trim()) {
      toast.error("Escreva o que vamos testar para mover para Testando");
      return null;
    }
    vamosTestar = resposta.trim();
  }
  try {
    await api(`/api/radar/${op.id}`, "PATCH", { status, ...(vamosTestar !== op.vamosTestar ? { vamosTestar } : {}) });
    toast.success(`${op.nome}: ${STATUS_LABEL[status]}`);
    return { status, vamosTestar };
  } catch (e) {
    avisarErro(e);
    return null;
  }
}

export function itensDeStatus(atual: Status, mover: (s: Status) => void): MenuItem[] {
  return STATUS.map((s) => ({ label: STATUS_LABEL[s], disabled: s === atual, hint: s === atual ? "atual" : undefined, onSelect: () => mover(s) }));
}

export function Duplicados({ lista }: { lista: { url: string; operacaoId: string; nome: string }[] }) {
  if (!lista.length) return null;
  return (
    <div role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
      {lista.map((d) => (
        <div key={d.operacaoId + d.url} className="break-words">
          Este link já está em{" "}
          <a href={`/radar/${d.operacaoId}`} className="font-medium underline">
            {d.nome}
          </a>
          : {d.url}
        </div>
      ))}
    </div>
  );
}

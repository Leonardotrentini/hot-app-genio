"use client";

/** Peças visuais comuns das telas de insights (fluxo e canais). */
import type { ReactNode } from "react";
import { Card } from "@/components/ui";

export const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const pctTxt = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR")}%`);

export function Delta({ atual, anterior, inverso = false }: { atual: number; anterior: number | undefined; inverso?: boolean }) {
  if (anterior == null) return null;
  if (anterior === 0) return atual > 0 ? <span className="text-xs text-white/40">novo no período</span> : null;
  const d = Math.round(((atual - anterior) / anterior) * 100);
  if (d === 0) return <span className="text-xs text-white/40">= período anterior</span>;
  const bom = inverso ? d < 0 : d > 0;
  return (
    <span className={`text-xs ${bom ? "text-accent" : "text-red-300"}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d)}% vs. anterior
    </span>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: string | number; sub?: ReactNode }) {
  return (
    <Card className="!p-4">
      <div className="text-[13px] text-white/50">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-white tabular-nums">{value}</div>
      <div className="mt-1 min-h-4">{sub}</div>
    </Card>
  );
}

/** Barras de uma série só (uma cor, sem legenda), tooltip no hover, rótulo só no máximo. */
export function Barras({
  titulo,
  dados,
  formato = (v) => String(v),
  rotuloX,
  cor = "var(--color-accent)",
}: {
  titulo: string;
  dados: { x: string; v: number; dica: string }[];
  formato?: (v: number) => string;
  rotuloX: (i: number) => string | null;
  cor?: string;
}) {
  const max = Math.max(1, ...dados.map((d) => d.v));
  const total = dados.reduce((a, d) => a + d.v, 0);
  const iMax = dados.findIndex((d) => d.v === max && d.v > 0);
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="text-sm font-medium text-white">{titulo}</h3>
        <span className="text-xs text-white/40">total {formato(total)}</span>
      </div>
      {total === 0 ? (
        <p className="py-10 text-center text-xs text-white/40">Sem movimento no período</p>
      ) : (
        <div className="relative">
          <div className="flex h-36 items-end gap-[2px] border-b border-line">
            {dados.map((d, i) => (
              <div key={d.x} className="group relative flex h-full flex-1 items-end" aria-label={d.dica}>
                <div
                  className="w-full rounded-t-[4px] transition-opacity group-hover:opacity-80"
                  style={{ height: d.v ? `${Math.max(3, (d.v / max) * 100)}%` : 0, background: cor }}
                />
                {i === iMax ? (
                  <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[10px] text-white/70">{formato(d.v)}</span>
                ) : null}
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface-2 px-2 py-1 text-[11px] text-white shadow-lg group-hover:block">
                  {d.dica}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-[2px]">
            {dados.map((d, i) => (
              <div key={d.x} className="flex-1 text-center text-[10px] text-white/40">
                {rotuloX(i) ?? ""}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Barra horizontal fina dentro da tabela (proporção do maior valor da coluna). */
export function MiniBar({ v, max, cor = "var(--color-accent)" }: { v: number; max: number; cor?: string }) {
  return (
    <div className="mt-1 h-1 w-full rounded bg-white/5">
      <div className="h-1 rounded" style={{ width: `${max ? (v / max) * 100 : 0}%`, background: cor }} />
    </div>
  );
}


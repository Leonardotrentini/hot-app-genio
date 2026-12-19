"use client";

import { Input } from "@/components/ui";
import { limitarDesconto, MAX_DESCONTO } from "@/lib/botoes";

/** Desconto em %: valores prontos ou um número à escolha. */
export function EscolherDesconto({ valor, onChange }: { valor: number; onChange: (pct: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {[0, 10, 20, 30, 50].map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={valor === v}
          onClick={() => onChange(v)}
          className={`inline-flex h-7 items-center rounded-full border px-2.5 text-xs transition-colors ${
            valor === v ? "border-accent/40 bg-accent/10 text-accent" : "border-line-strong text-fg-2 hover:border-white/20 hover:text-fg"
          }`}
        >
          {v ? `${v}%` : "Sem desconto"}
        </button>
      ))}
      <div className="ml-1 flex items-center gap-1.5 text-xs text-fg-3">
        <Input
          type="number"
          min={0}
          max={MAX_DESCONTO}
          aria-label="Desconto em porcentagem"
          className="w-20"
          value={valor || ""}
          placeholder="outro"
          onChange={(e) => onChange(limitarDesconto(e.target.value))}
        />
        %
      </div>
    </div>
  );
}

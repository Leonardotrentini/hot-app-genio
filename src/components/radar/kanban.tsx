"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionMenu } from "@/components/overlays";
import { STATUS, STATUS_LABEL, type Status } from "@/lib/radar/config";
import type { ItemLista } from "@/lib/radar/filtros";
import { curto, FotoOperacao, itensDeStatus, ScoreNumero, TendenciaTxt } from "./pecas";

/** Arrastar funciona com mouse; no celular (e no teclado) o menu ⋯ de cada card faz o mesmo. */
export function Kanban({ itens, onMover }: { itens: ItemLista[]; onMover: (op: ItemLista, s: Status) => void }) {
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<Status | null>(null);

  return (
    <div className="-mx-4 grid snap-x scroll-px-4 auto-cols-[82%] grid-flow-col gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:auto-cols-[260px] sm:scroll-px-6 sm:px-6 lg:mx-0 lg:scroll-px-0 lg:px-0 xl:auto-cols-[minmax(200px,1fr)]">
      {STATUS.map((s) => {
        const cards = itens.filter((i) => i.status === s);
        return (
          <section
            key={s}
            aria-label={STATUS_LABEL[s]}
            onDragOver={(e) => {
              if (!arrastando) return;
              e.preventDefault();
              setSobre(s);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setSobre(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const op = itens.find((i) => i.id === arrastando);
              setSobre(null);
              setArrastando(null);
              if (op && op.status !== s) onMover(op, s);
            }}
            className={`min-h-40 snap-start rounded-[var(--radius-card)] border p-2 transition-colors ${
              sobre === s ? "border-accent/60 bg-accent/[0.05]" : "border-line bg-white/[0.02]"
            }`}
          >
            <h2 className="flex items-center justify-between px-2 py-1.5 text-xs font-medium text-fg-2">
              {STATUS_LABEL[s]}
              <span className="text-fg-4 tabular-nums">{cards.length}</span>
            </h2>
            <div className="space-y-2">
              {cards.map((op) => (
                <article
                  key={op.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", op.id);
                    setArrastando(op.id);
                  }}
                  onDragEnd={() => {
                    setArrastando(null);
                    setSobre(null);
                  }}
                  className={`cursor-grab rounded-xl border border-line bg-surface p-3 active:cursor-grabbing ${arrastando === op.id ? "opacity-40" : ""}`}
                >
                  <div className="flex items-start gap-2.5">
                    <FotoOperacao nome={op.nome} url={op.fotoUrl} size={36} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/radar/${op.id}`} draggable={false} className="block truncate text-sm font-medium text-fg hover:underline">
                        {op.nome}
                      </Link>
                      <div className="truncate text-xs text-fg-3">{op.nicho || "Sem nicho"}</div>
                    </div>
                    <ActionMenu label={`Mover ${op.nome}`} items={itensDeStatus(op.status, (novo) => onMover(op, novo))} />
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-fg-2">
                    <ScoreNumero s={op.scores[op.objetivo]} />
                    <span className="tabular-nums">{curto(op.seguidores)} seg.</span>
                    <TendenciaTxt t={op.tendencia} />
                  </div>
                </article>
              ))}
              {!cards.length ? <p className="px-2 py-6 text-center text-xs text-fg-4">Nada aqui</p> : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

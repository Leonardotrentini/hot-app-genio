"use client";

import { useState } from "react";
import { Button, Card, CardHeader } from "@/components/ui";
import { REDES, TIPO_LINK_LABEL } from "@/lib/radar/config";
import { validas, type Medicao } from "@/lib/radar/score";
import { api, avisarErro, curto, dataBR, inteiro } from "./pecas";
import type { Ficha, MedicaoFicha } from "./tipos";

type Serie = { titulo: string; ler: (m: Medicao) => number | null | undefined };
const SERIES: Serie[] = [
  ...REDES.map((r) => ({ titulo: `Seguidores no ${TIPO_LINK_LABEL[r]}`, ler: (m: Medicao) => m.redes.find((x) => x.rede === r)?.seguidores })),
  { titulo: "Membros do canal", ler: (m) => m.canalMembros },
  { titulo: "Views por post do canal", ler: (m) => m.canalViews },
  { titulo: "Anúncios ativos", ler: (m) => m.anunciosAtivos },
];

/** Um gráfico por medida (escalas diferentes não dividem o mesmo eixo) e a tabela com todas as medições. */
export function Historico({ op, onMudou }: { op: Ficha; onMudou: () => void }) {
  const [ocupada, setOcupada] = useState<string | null>(null);
  const ms = validas(op.medicoes);
  const series = SERIES.map((s) => ({
    ...s,
    pontos: ms.flatMap((m) => {
      const v = s.ler(m);
      return v == null ? [] : [{ data: m.medidoEm, v }];
    }),
  })).filter((s) => s.pontos.length);

  async function desconsiderar(m: MedicaoFicha) {
    setOcupada(m.id);
    try {
      await api(`/api/radar/${op.id}/medicoes/${m.id}`, "PATCH", { desconsiderar: !m.desconsideradaEm });
      onMudou();
    } catch (e) {
      avisarErro(e);
    } finally {
      setOcupada(null);
    }
  }

  return (
    <Card>
      <CardHeader title="Histórico" description="Cada medição fica guardada. As desconsideradas não entram no score nem nos gráficos." />
      {!op.medicoes.length ? (
        <p className="py-6 text-center text-xs text-fg-3">Nenhuma medição ainda. Com duas, separadas por 7 dias ou mais, aparece o crescimento.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {series.map((s) => (
              <Linha key={s.titulo} titulo={s.titulo} pontos={s.pontos} />
            ))}
          </div>
          <ul className="mt-6 divide-y divide-white/5 border-t border-line">
            {[...op.medicoes].reverse().map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 py-3">
                <div className={`min-w-0 text-xs ${m.desconsideradaEm ? "text-fg-4 line-through" : "text-fg-2"}`}>
                  <div className="font-medium text-fg">{dataBR(m.medidoEm)}</div>
                  <div className="mt-0.5 break-words">{resumo(m)}</div>
                </div>
                <Button size="sm" variant="ghost" loading={ocupada === m.id} onClick={() => desconsiderar(m)}>
                  {m.desconsideradaEm ? "Considerar" : "Desconsiderar"}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function resumo(m: Medicao) {
  const parte = (v: number | null, nome: string) => (v == null ? [] : [`${inteiro(v)} ${nome}`]);
  return [
    ...m.redes.map((r) =>
      `${TIPO_LINK_LABEL[r.rede]}: ${[
        ...parte(r.seguidores, "seguidores"),
        ...parte(r.curtidas, "curtidas"),
        ...parte(r.comentarios, "comentários"),
        ...parte(r.views, "views"),
        ...parte(r.postsSemana, "posts por semana"),
      ].join(", ")}`,
    ),
    ...parte(m.canalMembros, "membros"),
    ...parte(m.canalViews, "views por post no canal"),
    ...parte(m.anunciosAtivos, "anúncios ativos"),
    ...parte(m.anuncioDiasNoAr, "dias no ar"),
  ].join(" · ");
}

function Linha({ titulo, pontos }: { titulo: string; pontos: { data: string; v: number }[] }) {
  const [foco, setFoco] = useState<number | null>(null);
  const t = pontos.map((p) => new Date(p.data).getTime());
  const [t0, t1] = [t[0], t[t.length - 1]];
  const valores = pontos.map((p) => p.v);
  const [min, max] = [Math.min(...valores), Math.max(...valores)];
  // posições em %: a linha estica com a largura, e os pontos e textos (HTML) não deformam
  const x = (i: number) => (t1 === t0 ? 50 : ((t[i] - t0) / (t1 - t0)) * 100);
  const y = (v: number) => (max === min ? 50 : 90 - ((v - min) / (max - min)) * 80);
  const i = foco ?? pontos.length - 1;

  return (
    <figure>
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-fg-2">{titulo}</span>
        <span className="text-sm font-semibold text-fg tabular-nums" aria-live="polite">
          {inteiro(pontos[i].v)} <span className="text-2xs font-normal text-fg-3">{dataBR(pontos[i].data)}</span>
        </span>
      </figcaption>
      <div className="mt-2 flex gap-2">
        <div className="flex h-28 w-12 shrink-0 flex-col justify-between py-1.5 text-right text-2xs text-fg-4 tabular-nums">
          <span>{max === min ? "" : curto(max)}</span>
          <span>{curto(min)}</span>
        </div>
        <div
          role="img"
          aria-label={`${titulo}: ${pontos.map((p) => `${inteiro(p.v)} em ${dataBR(p.data)}`).join("; ")}`}
          className="relative h-28 flex-1 border-b border-line"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * 100;
            setFoco(pontos.reduce((melhor, _, j) => (Math.abs(x(j) - px) < Math.abs(x(melhor) - px) ? j : melhor), 0));
          }}
          onPointerLeave={() => setFoco(null)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            {[10, 90].map((g) => (
              <line key={g} x1="0" x2="100" y1={g} y2={g} stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />
            ))}
            {foco != null ? <line x1={x(i)} x2={x(i)} y1="0" y2="100" stroke="var(--color-line-strong)" vectorEffect="non-scaling-stroke" /> : null}
            <polyline
              points={pontos.map((p, j) => `${x(j)},${y(p.v)}`).join(" ")}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            aria-hidden
            className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-surface"
            style={{ left: `${x(i)}%`, top: `${y(pontos[i].v)}%` }}
          />
        </div>
      </div>
      <div className="mt-1 flex justify-between pl-14 text-2xs text-fg-4">
        <span>{t1 === t0 ? "" : dataBR(pontos[0].data)}</span>
        <span>{dataBR(pontos[pontos.length - 1].data)}</span>
      </div>
    </figure>
  );
}

"use client";

/** Horário de silêncio do fluxo e a carência depois do /start. A carência vale para quem der /start depois de salvar. */
import { useState } from "react";
import { Badge, Button, Card, CardHeader, Input } from "@/components/ui";
import { MAX_CARENCIA_H } from "@/lib/quiet-hours";

export type SilencioConfig = { quietEnabled: boolean; quietStart: string; quietEnd: string; quietGraceHours: number };

export function SilencioCard({ bot, salvar }: { bot: SilencioConfig; salvar: (body: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [ativo, setAtivo] = useState(bot.quietEnabled);
  const [inicio, setInicio] = useState(bot.quietStart);
  const [fim, setFim] = useState(bot.quietEnd);
  const [carencia, setCarencia] = useState(String(bot.quietGraceHours));
  const [salvando, setSalvando] = useState(false);

  const horas = /^\d+$/.test(carencia.trim()) ? Number(carencia) : NaN;
  const erro =
    !inicio || !fim
      ? "Preencha o início e o fim"
      : inicio === fim
        ? "Início e fim não podem ser iguais"
        : !(horas <= MAX_CARENCIA_H)
          ? `Carência: horas inteiras, de 0 a ${MAX_CARENCIA_H}`
          : null;
  const sujo = ativo !== bot.quietEnabled || inicio !== bot.quietStart || fim !== bot.quietEnd || horas !== bot.quietGraceHours;

  async function enviar() {
    setSalvando(true);
    try {
      await salvar({ quietEnabled: ativo, quietStart: inicio, quietEnd: fim, quietGraceHours: horas }, "Horário de silêncio salvo");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Horário de silêncio"
        description="Horário de Brasília. As etapas do fluxo que cairiam nele esperam o fim. As do /start saem sempre."
        actions={
          <Badge tone={bot.quietEnabled ? "success" : "neutral"} dot>
            {bot.quietEnabled ? "Ligado" : "Desligado"}
          </Badge>
        }
      />
      <fieldset disabled={salvando} className="min-w-0 space-y-4">
        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-fg-2">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} className="accent-[var(--color-accent)]" />
          Segurar mensagens no horário de silêncio
        </label>
        <div className={`grid gap-3 sm:grid-cols-3 ${ativo ? "" : "opacity-50"}`}>
          <label className="block text-xs font-medium text-fg-2">
            Das
            <Input type="time" value={inicio} onChange={(e) => setInicio(e.target.value)} disabled={!ativo} className="mt-1.5" />
          </label>
          <label className="block text-xs font-medium text-fg-2">
            Até
            <Input type="time" value={fim} onChange={(e) => setFim(e.target.value)} disabled={!ativo} className="mt-1.5" />
          </label>
          <label className="block text-xs font-medium text-fg-2">
            Só depois de (horas)
            <Input type="number" min={0} max={MAX_CARENCIA_H} step={1} value={carencia} onChange={(e) => setCarencia(e.target.value)} disabled={!ativo} className="mt-1.5" />
          </label>
        </div>
        <p className="text-2xs text-fg-4">
          {horas > 0
            ? `Etapas "Após o /start" e "Sem compra" com menos de ${horas} h do /start saem no horário normal, mesmo no silêncio.`
            : "Com 0, o silêncio vale desde o /start. Com 24, por exemplo, só segura as etapas a partir de 24 h do /start."}
        </p>
      </fieldset>
      <div className="mt-4 flex items-center justify-end gap-3">
        <span className="text-2xs text-fg-4">
          {erro ? (
            <span className="text-red-300">{erro}</span>
          ) : sujo ? (
            <span className="text-amber-300">● alterações não salvas</span>
          ) : (
            "A carência vale para quem der /start depois de salvar"
          )}
        </span>
        <Button size="sm" onClick={() => void enviar()} loading={salvando} disabled={!sujo || Boolean(erro)}>
          Salvar silêncio
        </Button>
      </div>
    </Card>
  );
}

"use client";

import { useId, useState, type FormEvent } from "react";
import { Button, Input, Label } from "@/components/ui";
import { toast } from "@/components/feedback";
import { Sheet } from "@/components/overlays";
import { REDES, TIPO_LINK_LABEL, type Rede } from "@/lib/radar/config";
import { hojeBR, lerNumero } from "@/lib/radar/regras";
import { ultimo, validas, type Medicao, type RedeMedida } from "@/lib/radar/score";
import { api, avisarErro, dataBR, inteiro } from "./pecas";
import type { Ficha } from "./tipos";

const CAMPOS_REDE = [
  ["seguidores", "Seguidores"],
  ["curtidas", "Curtidas (média)"],
  ["comentarios", "Comentários (média)"],
  ["views", "Views (média)"],
  ["postsSemana", "Posts por semana"],
] as const satisfies readonly (readonly [keyof RedeMedida, string])[];
const CAMPOS_GERAIS = [
  ["canalMembros", "Membros do canal"],
  ["canalViews", "Views por post (média)"],
  ["anunciosAtivos", "Anúncios ativos"],
  ["anuncioDiasNoAr", "Dias no ar do mais antigo"],
] as const satisfies readonly (readonly [keyof Medicao, string])[];

/** Medição nova, com o último valor de cada campo como referência. Monte só quando aberto. */
export function MedicaoForm({ op, onClose, onSalvo }: { op: Ficha; onClose: () => void; onSalvo: () => void }) {
  const formId = useId();
  const ms = validas(op.medicoes);
  const usadas = REDES.filter((r) => op.links.some((l) => l.tipo === r) || ms.some((m) => m.redes.some((x) => x.rede === r)));
  const [redes, setRedes] = useState<Rede[]>(usadas.length ? usadas : ["INSTAGRAM"]);
  const [data, setData] = useState(hojeBR);
  const [v, setV] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const ler = (k: string) => lerNumero(v[k] ?? "");
      await api(`/api/radar/${op.id}/medicoes`, "POST", {
        data,
        redes: redes.map((rede) => ({ rede, ...Object.fromEntries(CAMPOS_REDE.map(([c]) => [c, ler(`${rede}.${c}`)])) })),
        ...Object.fromEntries(CAMPOS_GERAIS.map(([c]) => [c, ler(c)])),
      });
      toast.success("Medição registrada");
      onSalvo();
    } catch (err) {
      avisarErro(err);
      setSalvando(false);
    }
  }

  const campo = (chave: string, rotulo: string, ler: (m: Medicao) => number | null | undefined) => {
    const u = ultimo(ms, ler);
    return (
      <div key={chave}>
        <Label>{rotulo}</Label>
        <Input
          aria-label={rotulo}
          inputMode="decimal"
          autoComplete="off"
          placeholder="não sei"
          value={v[chave] ?? ""}
          onChange={(e) => setV((x) => ({ ...x, [chave]: e.target.value }))}
        />
        <p className="mt-1 text-2xs text-fg-3">{u ? `Último: ${inteiro(u.valor)} em ${dataBR(String(u.medicao.medidoEm))}` : "Sem valor anterior"}</p>
      </div>
    );
  };
  const bloco = "grid grid-cols-2 gap-3";
  const titulo = "mb-2 text-sm font-medium text-fg";

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nova medição"
      description="Preencha só o que souber. Vazio quer dizer “não sei”, não zero."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            Registrar
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-6">
        <div>
          <Label>Data</Label>
          <Input aria-label="Data" type="date" value={data} max={hojeBR()} onChange={(e) => setData(e.target.value)} required />
        </div>
        {redes.map((r) => (
          <fieldset key={r}>
            <legend className={titulo}>
              {TIPO_LINK_LABEL[r]} <span className="text-xs font-normal text-fg-3">médias dos últimos 12 posts</span>
            </legend>
            <div className={bloco}>{CAMPOS_REDE.map(([c, l]) => campo(`${r}.${c}`, l, (m) => m.redes.find((x) => x.rede === r)?.[c]))}</div>
          </fieldset>
        ))}
        {redes.length < REDES.length ? (
          <div className="flex flex-wrap gap-2">
            {REDES.filter((r) => !redes.includes(r)).map((r) => (
              <Button key={r} type="button" size="sm" variant="secondary" onClick={() => setRedes((x) => [...x, r])}>
                + {TIPO_LINK_LABEL[r]}
              </Button>
            ))}
          </div>
        ) : null}
        <fieldset>
          <legend className={titulo}>Canal e anúncios</legend>
          <div className={bloco}>{CAMPOS_GERAIS.map(([c, l]) => campo(c, l, (m) => m[c]))}</div>
        </fieldset>
        <p className="text-xs text-fg-3">Aceita 12.300, 12,3 mil e 1,2 mi.</p>
      </form>
    </Sheet>
  );
}

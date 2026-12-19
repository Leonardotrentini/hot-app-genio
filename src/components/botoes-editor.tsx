"use client";

/** Botões embaixo da mensagem (/start padrão e etapas do fluxo): próxima etapa, planos, link. */
import { ArrowDown, ArrowUp, FastForward, Link2, List, Plus, ShoppingBag, Trash2, type LucideIcon } from "lucide-react";
import { EmojiInput } from "@/components/emoji-textarea";
import { Input, Select } from "@/components/ui";
import { MAX_BOTOES, MAX_TEXTO_BOTAO, rotuloBotao, type Botao } from "@/lib/botoes";

export type PlanoBotao = { id: string; name: string; priceCents: number; isActive?: boolean };
export type EtapaBotao = { id: string; rotulo: string; publicado: boolean };

const TIPO: Record<Botao["tipo"], { nome: string; icone: LucideIcon; ajuda: string }> = {
  etapa: { nome: "Ir para etapa", icone: FastForward, ajuda: "Quem toca recebe a etapa na hora, sem esperar o horário. Se não houver mais nenhuma, o bot mostra os planos." },
  plano: { nome: "Comprar plano", icone: ShoppingBag, ajuda: "Quem toca já recebe o PIX deste plano." },
  mostrar_planos: { nome: "Ver todos os planos", icone: List, ajuda: "Quem toca vê a lista dos planos ativos." },
  url: { nome: "Link", icone: Link2, ajuda: "Abre um site, canal ou conversa." },
};
const ICONE = "flex h-7 w-7 items-center justify-center rounded-md text-fg-4 transition-colors hover:bg-white/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-30";
const CHIP =
  "inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-xs text-fg-2 transition-colors hover:border-white/25 hover:bg-white/[0.04] hover:text-fg disabled:pointer-events-none disabled:opacity-40";

export function BotoesEditor({
  value,
  onChange,
  planos,
  etapas,
}: {
  value: Botao[];
  onChange: (b: Botao[]) => void;
  planos: PlanoBotao[];
  etapas: EtapaBotao[];
}) {
  const cheio = value.length >= MAX_BOTOES;
  const add = (b: Botao) => onChange([...value, b]);
  const trocar = (i: number, j: number) => {
    const l = [...value];
    [l[i], l[j]] = [l[j], l[i]];
    onChange(l);
  };
  const livres = planos.filter((p) => p.isActive !== false && !value.some((b) => b.tipo === "plano" && b.planId === p.id));

  return (
    <div className="space-y-2">
      {value.map((b, i) => {
        const t = TIPO[b.tipo];
        const set = (nb: Botao) => onChange(value.map((x, j) => (j === i ? nb : x)));
        const etapa = b.tipo === "etapa" && b.stepId ? etapas.find((e) => e.id === b.stepId) : undefined;
        const plano = b.tipo === "plano" ? planos.find((p) => p.id === b.planId) : undefined;
        return (
          <div key={i} className="space-y-2 rounded-lg border border-line bg-white/[0.015] p-2.5">
            <div className="flex items-center gap-2">
              <t.icone className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg-2">{t.nome}</span>
              <button type="button" className={ICONE} disabled={i === 0} onClick={() => trocar(i, i - 1)} aria-label="Subir botão">
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button type="button" className={ICONE} disabled={i === value.length - 1} onClick={() => trocar(i, i + 1)} aria-label="Descer botão">
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Remover botão"
                className={`${ICONE} hover:!bg-red-500/10 hover:!text-red-300`}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className={`grid gap-2 ${b.tipo === "mostrar_planos" ? "" : "sm:grid-cols-2"}`}>
              <EmojiInput
                aria-label="Texto do botão"
                maxLength={MAX_TEXTO_BOTAO}
                placeholder={b.tipo === "url" ? "Texto do botão" : rotuloBotao({ ...b, texto: "" }, planos)}
                value={b.texto ?? ""}
                onChange={(e) => set({ ...b, texto: e.target.value } as Botao)}
              />
              {b.tipo === "url" ? (
                <Input type="url" aria-label="Link do botão" placeholder="https://…" value={b.url} onChange={(e) => set({ ...b, url: e.target.value })} />
              ) : null}
              {b.tipo === "plano" ? (
                <Select aria-label="Plano do botão" value={b.planId} onChange={(e) => set({ ...b, planId: e.target.value })}>
                  {!plano ? <option value={b.planId}>Plano indisponível</option> : null}
                  {planos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.isActive === false ? " (pausado)" : ""}
                    </option>
                  ))}
                </Select>
              ) : null}
              {b.tipo === "etapa" ? (
                <Select aria-label="Etapa do botão" value={b.stepId ?? ""} onChange={(e) => set({ ...b, stepId: e.target.value || null })}>
                  <option value="">Próxima da sequência</option>
                  {b.stepId && !etapa ? <option value={b.stepId}>Etapa excluída</option> : null}
                  {etapas.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.rotulo}
                      {e.publicado ? "" : " (rascunho)"}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
            <p className="text-2xs text-fg-4">{t.ajuda}</p>
            {etapa && !etapa.publicado ? <Aviso>Esta etapa está em rascunho. Publique o fluxo; até lá, o botão mostra os planos.</Aviso> : null}
            {b.tipo === "etapa" && !b.stepId && !etapas.some((e) => e.publicado) ? (
              <Aviso>Nenhuma etapa publicada ainda. Publique o fluxo; até lá, o botão mostra os planos.</Aviso>
            ) : null}
            {plano?.isActive === false ? <Aviso>Plano pausado: este botão não aparece para o cliente.</Aviso> : null}
          </div>
        );
      })}

      {cheio ? (
        <p className="text-2xs text-fg-4">Limite de {MAX_BOTOES} botões.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={CHIP} onClick={() => add({ tipo: "etapa", stepId: null, texto: "" })}>
            <Plus className="h-3 w-3" /> Próxima etapa
          </button>
          <button type="button" className={CHIP} onClick={() => add({ tipo: "mostrar_planos", texto: "" })}>
            <Plus className="h-3 w-3" /> Ver todos os planos
          </button>
          <button type="button" className={CHIP} onClick={() => add({ tipo: "url", texto: "", url: "" })}>
            <Plus className="h-3 w-3" /> Link
          </button>
          {livres.map((p) => (
            <button key={p.id} type="button" className={CHIP} onClick={() => add({ tipo: "plano", planId: p.id, texto: "" })}>
              <ShoppingBag className="h-3 w-3 shrink-0 text-fg-4" />
              <span className="truncate">{p.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Aviso({ children }: { children: React.ReactNode }) {
  return <p className="text-2xs text-amber-300">{children}</p>;
}

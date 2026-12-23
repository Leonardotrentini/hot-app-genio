"use client";

import { useId, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Input, Label, Select, TextArea } from "@/components/ui";
import { toast } from "@/components/feedback";
import { Sheet } from "@/components/overlays";
import { AVISO_DADOS, OBJETIVO_LABEL, OBJETIVOS, PERGUNTA_TESTE, TIPO_LINK_LABEL, TIPOS_LINK, type Objetivo, type TipoLink } from "@/lib/radar/config";
import { adivinharTipo, lerNumero } from "@/lib/radar/regras";
import { api, avisarErro } from "./pecas";
import type { Ficha } from "./tipos";

export type Secao = "dados" | "links" | "planos" | "analise";
const TITULO: Record<Secao, string> = { dados: "Editar dados", links: "Editar links", planos: "Editar planos", analise: "Editar análise" };

const ANALISE = [
  ["gancho", "Gancho principal"],
  ["modelar", "O que modelar"],
  ["evitar", "O que evitar"],
  ["vamosTestar", PERGUNTA_TESTE],
  ["observacoes", "Observações"],
] as const;

/** Uma parte da ficha por vez. Monte só quando aberto (os campos começam com os valores atuais). */
export function EditarForm({ op, secao, onClose, onSalvo }: { op: Ficha; secao: Secao; onClose: () => void; onSalvo: () => void }) {
  const formId = useId();
  const [salvando, setSalvando] = useState(false);
  const [dados, setDados] = useState({ nome: op.nome, nicho: op.nicho ?? "", tags: op.tags.join(", "), objetivo: op.objetivo });
  const [analise, setAnalise] = useState(() => Object.fromEntries(ANALISE.map(([k]) => [k, op[k] ?? ""])) as Record<(typeof ANALISE)[number][0], string>);
  const [links, setLinks] = useState(() =>
    op.links.length ? op.links.map((l) => ({ tipo: l.tipo, url: l.url, observacao: l.observacao ?? "" })) : [{ tipo: "OUTRO" as TipoLink, url: "", observacao: "" }],
  );
  const [planos, setPlanos] = useState(() =>
    op.planos.length
      ? op.planos.map((p) => ({ nome: p.nome, preco: (p.precoCents / 100).toFixed(2).replace(".", ","), dias: p.duracaoDias ? String(p.duracaoDias) : "" }))
      : [{ nome: "", preco: "", dias: "" }],
  );

  function corpo() {
    if (secao === "dados") return { ...dados, tags: dados.tags.split(",").map((t) => t.trim()).filter(Boolean) };
    if (secao === "analise") return analise;
    if (secao === "links") return { links: links.filter((l) => l.url.trim()) };
    return {
      planos: planos
        .filter((p) => p.nome.trim() || p.preco.trim())
        .map((p) => {
          const preco = lerNumero(p.preco);
          if (preco == null) throw new Error(`Informe o preço do plano ${p.nome}`);
          return { nome: p.nome, precoCents: Math.round(preco * 100), duracaoDias: lerNumero(p.dias) };
        }),
    };
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const d = await api<{ duplicados: { nome: string }[] }>(`/api/radar/${op.id}`, "PATCH", corpo());
      toast.success("Salvo", d.duplicados.length ? { descricao: `Tem link que também está em ${[...new Set(d.duplicados.map((x) => x.nome))].join(", ")}.` } : {});
      onSalvo();
    } catch (err) {
      avisarErro(err);
      setSalvando(false);
    }
  }

  const troca = <T,>(lista: T[], i: number, p: Partial<T>) => lista.map((x, j) => (j === i ? { ...x, ...p } : x));
  const remover = (onClick: () => void, rotulo: string) => (
    <Button type="button" variant="ghost" size="sm" onClick={onClick} aria-label={rotulo}>
      <Trash2 className="h-4 w-4" />
    </Button>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={TITULO[secao]}
      description={op.nome}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            Salvar
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-4">
        {secao === "dados" ? (
          <>
            <div>
              <Label>Nome artístico</Label>
              <Input aria-label="Nome artístico" value={dados.nome} maxLength={80} required onChange={(e) => setDados({ ...dados, nome: e.target.value })} />
            </div>
            <div>
              <Label>Nicho ou estilo</Label>
              <Input aria-label="Nicho ou estilo" value={dados.nicho} maxLength={80} onChange={(e) => setDados({ ...dados, nicho: e.target.value })} />
            </div>
            <div>
              <Label>Tags (separadas por vírgula)</Label>
              <Input aria-label="Tags" value={dados.tags} onChange={(e) => setDados({ ...dados, tags: e.target.value })} />
            </div>
            <div>
              <Label>Objetivo</Label>
              <Select aria-label="Objetivo" value={dados.objetivo} onChange={(e) => setDados({ ...dados, objetivo: e.target.value as Objetivo })}>
                {OBJETIVOS.map((o) => (
                  <option key={o} value={o}>
                    {OBJETIVO_LABEL[o]}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-xs text-fg-3">{AVISO_DADOS}</p>
          </>
        ) : null}

        {secao === "links" ? (
          <>
            {links.map((l, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-line p-3">
                <div className="flex gap-2">
                  <Select aria-label={`Tipo do link ${i + 1}`} value={l.tipo} onChange={(e) => setLinks(troca(links, i, { tipo: e.target.value as TipoLink }))}>
                    {TIPOS_LINK.map((t) => (
                      <option key={t} value={t}>
                        {TIPO_LINK_LABEL[t]}
                      </option>
                    ))}
                  </Select>
                  {remover(() => setLinks(links.filter((_, j) => j !== i)), `Remover link ${i + 1}`)}
                </div>
                <Input
                  aria-label={`Endereço do link ${i + 1}`}
                  inputMode="url"
                  autoCapitalize="none"
                  placeholder={l.tipo === "PAGINA_ANUNCIOS" ? "Página do Facebook ou Biblioteca de Anúncios" : "https://"}
                  value={l.url}
                  onChange={(e) => setLinks(troca(links, i, { url: e.target.value, ...(l.tipo === "OUTRO" ? { tipo: adivinharTipo(e.target.value) ?? l.tipo } : {}) }))}
                />
                <Input aria-label={`Observação do link ${i + 1}`} placeholder="Observação (opcional)" maxLength={300} value={l.observacao} onChange={(e) => setLinks(troca(links, i, { observacao: e.target.value }))} />
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => setLinks([...links, { tipo: "OUTRO", url: "", observacao: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Adicionar link
            </Button>
          </>
        ) : null}

        {secao === "planos" ? (
          <>
            {planos.map((p, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-line p-3">
                <div className="flex gap-2">
                  <Input aria-label={`Nome do plano ${i + 1}`} placeholder="Nome do plano" maxLength={80} value={p.nome} onChange={(e) => setPlanos(troca(planos, i, { nome: e.target.value }))} />
                  {remover(() => setPlanos(planos.filter((_, j) => j !== i)), `Remover plano ${i + 1}`)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input aria-label={`Preço do plano ${i + 1} em reais`} inputMode="decimal" placeholder="Preço (R$)" value={p.preco} onChange={(e) => setPlanos(troca(planos, i, { preco: e.target.value }))} />
                  <Input aria-label={`Duração do plano ${i + 1} em dias`} inputMode="numeric" placeholder="Dias (vazio = vitalício)" value={p.dias} onChange={(e) => setPlanos(troca(planos, i, { dias: e.target.value }))} />
                </div>
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => setPlanos([...planos, { nome: "", preco: "", dias: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Adicionar plano
            </Button>
          </>
        ) : null}

        {secao === "analise"
          ? ANALISE.map(([k, rotulo]) => (
              <div key={k}>
                <Label>{rotulo}</Label>
                <TextArea aria-label={rotulo} rows={3} maxLength={3000} value={analise[k]} onChange={(e) => setAnalise({ ...analise, [k]: e.target.value })} />
                {k === "observacoes" ? <p className="mt-1.5 text-xs text-amber-200/80">{AVISO_DADOS}</p> : null}
              </div>
            ))
          : null}
      </form>
    </Sheet>
  );
}

"use client";

/** Teste A/B de uma etapa publicada: cria a versão B, mostra o resultado e encerra. */
import { useEffect, useState } from "react";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { Button, Label, Select } from "@/components/ui";
import { confirmar } from "@/components/feedback";

type Midia = { id: string; pasta: string; nome: string; tipo: string; ordem: number };
type Plan = { id: string; name: string; priceCents: number; isActive: boolean };
type Braco = { receberam: number; geraramPix: number; compraram: number; receitaCents: number; bloquearam: number; taxaPix: number | null; taxaCompra: number | null };
type Teste =
  | { ativo: false }
  | {
      ativo: true;
      desde: string;
      versaoB: { texto: string; midiaId: string | null; planos: string[] };
      resultado: { A: Braco; B: Braco };
      veredito: { lider: "A" | "B" | null; confiavel: boolean; texto: string; metrica: "compra" | "pix" };
    };

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR")}%`);

export function AbTesteEtapa(props: {
  botId: string;
  stepId: string;
  base: { texto: string; midiaId: string | null; planos: string[] };
  midias: Midia[];
  plans: Plan[];
  onChanged: () => void;
}) {
  const { botId, stepId, base, midias, plans, onChanged } = props;
  const [teste, setTeste] = useState<Teste | null>(null);
  const [form, setForm] = useState<{ texto: string; midiaId: string | null; planos: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/bots/${botId}/flow-steps/${stepId}/ab`)
      .then((r) => r.json())
      .then((d) => {
        if (!vivo) return;
        setTeste(d.error ? { ativo: false } : d);
        setForm(null);
        setErro("");
      })
      .catch(() => vivo && setTeste({ ativo: false }));
    return () => {
      vivo = false;
    };
  }, [botId, stepId, versao]);

  async function enviar(body: Record<string, unknown>, aviso?: string) {
    if (aviso && !(await confirmar({ titulo: "Confirmar teste A/B", descricao: aviso, acao: "Confirmar" }))) return;
    setBusy(true);
    setErro("");
    try {
      const res = await fetch(`/api/bots/${botId}/flow-steps/${stepId}/ab`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!res.ok) setErro(d.error || "Erro");
      else {
        setVersao((x) => x + 1);
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  const pastas: Record<string, Midia[]> = {};
  for (const m of midias) (pastas[m.pasta] ??= []).push(m);
  const nomeMidia = (id: string | null) => {
    if (!id) return "sem mídia";
    const m = midias.find((x) => x.id === id);
    return m ? `${m.pasta}/${m.nome}` : "mídia";
  };

  if (!teste) return null;

  return (
    <div className="space-y-3 rounded-lg border border-line bg-white/[0.03] p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-white">Teste A/B</h4>
        {teste.ativo ? (
          <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-2xs text-sky-200">
            rodando desde {new Date(teste.desde).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}
          </span>
        ) : null}
      </div>

      {!teste.ativo && !form ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-fg-3">
            Crie uma versão B (outro texto, mídia ou preço). Metade dos leads recebe cada uma e o painel mostra qual vende mais.
          </p>
          <Button variant="secondary" onClick={() => setForm({ ...base, planos: [...base.planos] })}>
            Criar versão B
          </Button>
        </div>
      ) : null}

      {!teste.ativo && form ? (
        <div className="space-y-3">
          <p className="text-xs text-fg-3">
            A versão A é a etapa publicada. Botões, áudio, atraso e gatilho são os mesmos nas duas.
          </p>
          <div>
            <Label>Mensagem da versão B</Label>
            <EmojiTextArea rows={4} value={form.texto} onChange={(e) => setForm({ ...form, texto: e.target.value })} />
          </div>
          <div>
            <Label>Mídia da versão B</Label>
            <Select value={form.midiaId || ""} onChange={(e) => setForm({ ...form, midiaId: e.target.value || null })}>
              <option value="">Sem mídia</option>
              {Object.entries(pastas).map(([pasta, items]) => (
                <optgroup key={pasta} label={pasta}>
                  {items.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.ordem}. {m.nome} {m.tipo === "video" ? "· vídeo" : "· foto"}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          {plans.length ? (
            <div>
              <Label>Produtos da versão B</Label>
              <div className="flex flex-wrap gap-2">
                {plans.map((p) => {
                  const on = form.planos.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setForm({ ...form, planos: on ? form.planos.filter((x) => x !== p.id) : [...form.planos, p.id] })}
                      className={`rounded-full px-2.5 py-1 text-xs ${on ? "bg-accent text-accent-fg" : "bg-white/10 text-fg-2"} ${p.isActive ? "" : "opacity-50"}`}
                    >
                      {p.name} · {brl(p.priceCents)}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setForm(null)} disabled={busy}>
              Cancelar
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                enviar(
                  { acao: "iniciar", ...form },
                  "Começar o teste agora? A partir de já, metade dos leads que chegarem nesta etapa recebe a versão B.",
                )
              }
            >
              Começar teste
            </Button>
          </div>
        </div>
      ) : null}

      {teste.ativo ? (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-fg-3">
                <tr>
                  <th className="py-1 pr-2 font-normal">Versão</th>
                  <th className="px-2 py-1 text-right font-normal">Receberam</th>
                  <th className="px-2 py-1 text-right font-normal">Geraram PIX</th>
                  <th className="px-2 py-1 text-right font-normal">Compraram</th>
                  <th className="px-2 py-1 text-right font-normal">Receita</th>
                  <th className="py-1 pl-2 text-right font-normal">Bloquearam</th>
                </tr>
              </thead>
              <tbody className="text-fg">
                {(["A", "B"] as const).map((v) => {
                  const r = teste.resultado[v];
                  const lider = teste.veredito.lider === v;
                  return (
                    <tr key={v} className="border-t border-white/5">
                      <td className="py-1.5 pr-2">
                        <span className={lider ? "font-semibold text-accent" : ""}>{v}</span>
                        <span className="ml-1 text-fg-3">{v === "A" ? "atual" : nomeMidia(teste.versaoB.midiaId)}</span>
                      </td>
                      <td className="px-2 text-right tabular-nums">{r.receberam}</td>
                      <td className="px-2 text-right tabular-nums">
                        {r.geraramPix} <span className="text-fg-3">({pct(r.taxaPix)})</span>
                      </td>
                      <td className="px-2 text-right tabular-nums">
                        {r.compraram} <span className="text-fg-3">({pct(r.taxaCompra)})</span>
                      </td>
                      <td className="px-2 text-right tabular-nums">{brl(r.receitaCents)}</td>
                      <td className="pl-2 text-right tabular-nums">{r.bloquearam}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className={`text-xs ${teste.veredito.confiavel ? "text-accent" : "text-fg-2"}`}>{teste.veredito.texto}</p>
          <details className="text-xs text-fg-2">
            <summary className="cursor-pointer text-fg-3">Ver texto da versão B</summary>
            <p className="mt-1 whitespace-pre-wrap">{teste.versaoB.texto.replace(/<[^>]+>/g, "") || "(sem texto)"}</p>
          </details>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => enviar({ acao: "encerrar", vencedora: "A" }, "Encerrar o teste e manter a versão A (a etapa como está)?")}
            >
              Encerrar e ficar com A
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                enviar(
                  { acao: "encerrar", vencedora: "B" },
                  "Encerrar o teste e trocar a etapa publicada pela versão B? Todos os leads passam a receber a B.",
                )
              }
            >
              Encerrar e ficar com B
            </Button>
          </div>
        </div>
      ) : null}

      {erro ? <p className="text-xs text-red-300">{erro}</p> : null}
    </div>
  );
}

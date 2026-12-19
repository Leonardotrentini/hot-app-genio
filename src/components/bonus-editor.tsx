"use client";

/** Bônus do plano: o que a pessoa ganha e como cada um é entregue depois do pagamento. */
import { useEffect, useState } from "react";
import { Gift, Plus, Trash2 } from "lucide-react";
import { EmojiInput, EmojiTextArea } from "@/components/emoji-textarea";
import { toast } from "@/components/feedback";
import { MidiasPicker, type MidiaItem } from "@/components/midia-picker";
import { Button, Input, Label, Select } from "@/components/ui";
import { bonusVazio, MAX_BONUS, MAX_MIDIAS_BONUS, type Bonus, type EntregaBonus } from "@/lib/bonus";

const ENTREGA: Record<EntregaBonus, { label: string; ajuda: string }> = {
  privado: { label: "No privado, pelo bot", ajuda: "O bot manda o texto e as mídias na conversa, logo depois do pagamento." },
  canal: { label: "Acesso a outro canal", ajuda: "O bot manda um convite só dessa pessoa. O acesso dura o mesmo que o plano." },
  link: { label: "Link", ajuda: "O bot manda o link (pasta, grupo, site…) na conversa." },
  manual: {
    label: "Manual (eu entrego no privado)",
    ajuda: "O bot avisa que o bônus vem em breve. O pedido fica marcado em Transações até você confirmar a entrega.",
  },
};

export function BonusEditor({
  botId,
  canais,
  value,
  onChange,
  onEnviando,
}: {
  botId: string;
  /** canais que podem ser bônus (sem o canal do próprio plano) */
  canais: { id: string; title: string }[];
  value: Bonus[];
  onChange: (fn: (atual: Bonus[]) => Bonus[]) => void;
  /** há arquivo subindo: segure o "Salvar" */
  onEnviando: (sim: boolean) => void;
}) {
  const [enviando, setEnviando] = useState(0);
  const [versao, setVersao] = useState(0);
  useEffect(() => onEnviando(enviando > 0), [enviando, onEnviando]);

  const usaMidia = value.some((b) => b.entrega === "privado");
  const [carregado, setCarregado] = useState<{ botId: string; itens: MidiaItem[] } | null>(null);
  const midias = carregado?.botId === botId ? carregado.itens : null;

  useEffect(() => {
    if (!botId || !usaMidia) return;
    let vivo = true;
    fetch(`/api/media?botId=${encodeURIComponent(botId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { itens: (MidiaItem & { status: string })[] }) => {
        if (vivo) setCarregado({ botId, itens: d.itens.filter((m) => m.status === "ready") });
      })
      .catch(() => {
        if (!vivo) return;
        setCarregado((c) => (c?.botId === botId ? c : { botId, itens: [] }));
        toast.error("Não deu para carregar as mídias do cofre");
      });
    return () => {
      vivo = false;
    };
  }, [botId, usaMidia, versao]);

  return (
    <section className="space-y-3 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium text-fg">
            <Gift className="h-4 w-4 text-accent" /> Bônus
          </h3>
          <p className="mt-0.5 text-xs text-fg-3">O que a pessoa ganha além do plano. Cada bônus chega numa mensagem separada.</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="shrink-0"
          disabled={value.length >= MAX_BONUS}
          onClick={() => onChange((l) => [...l, bonusVazio()])}
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar
        </Button>
      </div>

      {value.map((b, i) => {
        const mudar = (c: Partial<Bonus>) => onChange((l) => l.map((x, j) => (j === i ? { ...x, ...c } : x)));
        return (
          <div key={i} className="space-y-3 rounded-lg border border-line bg-white/[0.015] p-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Label>{value.length > 1 ? `Bônus ${i + 1}: o que a pessoa ganha` : "O que a pessoa ganha"}</Label>
                <EmojiInput value={b.nome} maxLength={120} onChange={(e) => mudar({ nome: e.target.value })} placeholder="Ex.: Pack com 20 fotos 🔥" />
              </div>
              <button
                type="button"
                // com arquivo subindo, remover trocaria a posição dos bônus
                disabled={enviando > 0}
                aria-label={`Remover bônus ${b.nome || i + 1}`}
                onClick={() => onChange((l) => l.filter((_, j) => j !== i))}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-fg-4 disabled:pointer-events-none disabled:opacity-40 transition-colors hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div>
              <Label>Como entregar o bônus</Label>
              <Select value={b.entrega} onChange={(e) => mudar({ entrega: e.target.value as EntregaBonus })}>
                {(Object.keys(ENTREGA) as EntregaBonus[]).map((k) => (
                  <option key={k} value={k}>
                    {ENTREGA[k].label}
                  </option>
                ))}
              </Select>
              <p className="mt-1.5 text-2xs text-fg-4">{ENTREGA[b.entrega].ajuda}</p>
            </div>

            {b.entrega === "canal" ? (
              <div>
                <Label>Canal do bônus</Label>
                <Select value={b.canalId ?? ""} onChange={(e) => mudar({ canalId: e.target.value || null })}>
                  <option value="">{canais.length ? "Escolha…" : "Nenhum outro canal neste bot"}</option>
                  {canais.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}
            {b.entrega === "link" ? (
              <div>
                <Label>Link do bônus</Label>
                <Input type="url" value={b.link ?? ""} onChange={(e) => mudar({ link: e.target.value || null })} placeholder="https://…" />
              </div>
            ) : null}
            {b.entrega === "privado" ? (
              <div>
                <Label>Fotos e vídeos</Label>
                {botId ? (
                  <MidiasPicker
                    key={botId}
                    botId={botId}
                    midias={midias}
                    value={b.midiaIds}
                    max={MAX_MIDIAS_BONUS}
                    onChange={(fn) => onChange((l) => l.map((x, j) => (j === i ? { ...x, midiaIds: fn(x.midiaIds) } : x)))}
                    onEnviando={(sim) => setEnviando((n) => n + (sim ? 1 : -1))}
                    onAbrirCofre={() => setVersao((v) => v + 1)}
                    onEnviada={(m) =>
                      setCarregado((c) => ({ botId, itens: [...(c?.botId === botId ? c.itens : []).filter((x) => x.id !== m.id), m] }))
                    }
                  />
                ) : (
                  <p className="text-xs text-fg-3">Escolha o bot do plano para usar mídia.</p>
                )}
                <p className="mt-1.5 text-2xs text-fg-4">
                  Até {MAX_MIDIAS_BONUS}, enviados juntos. Vídeo acima de 49 MB é diminuído aqui no navegador antes de subir: deixe esta aba aberta.
                </p>
              </div>
            ) : null}
            <div>
              <Label>Mensagem do bônus</Label>
              <EmojiTextArea
                rows={2}
                maxLength={3000}
                value={b.mensagem}
                onChange={(e) => mudar({ mensagem: e.target.value })}
                placeholder={b.entrega === "manual" ? "Opcional. Padrão: “Seu bônus vai ser enviado aqui no privado em breve.”" : "Opcional. Ex.: Aproveita, amor 😈"}
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}

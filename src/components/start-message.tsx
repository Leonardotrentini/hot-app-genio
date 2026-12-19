"use client";

/** Mensagem padrão do /start: a mesma em Configurações e no Fluxo do bot. Salvar vale na hora (não tem rascunho). */
import { useState } from "react";
import { BotAvatar } from "@/components/bot-avatar";
import { BotoesEditor, type EtapaBotao, type PlanoBotao } from "@/components/botoes-editor";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { toast } from "@/components/feedback";
import { limitarApagar, MidiaPicker, ProtecaoMidia, type MidiaItem } from "@/components/midia-picker";
import { TelegramPreview } from "@/components/telegram-preview";
import { Button, Label } from "@/components/ui";
import { efeitoDe, EFEITO_IDS, EFEITOS, problemaDoBotao, rotuloBotao, type Botao, type Efeito } from "@/lib/botoes";

export type StartConfig = {
  startMessage: string;
  startMediaId: string | null;
  startSpoiler: boolean;
  startProtegerConteudo: boolean;
  startApagarAposSegundos: number | null;
  startBotoes: Botao[];
  startEfeito: Efeito | null;
};
type Campos = StartConfig;

/** Edições por cima do que está salvo. `onSaved` deve recarregar `salvo`. */
export function useStartMessage(botId: string, salvo: StartConfig | null, onSaved: () => Promise<unknown>) {
  const [edicoes, setEdicoes] = useState<Partial<Campos>>({});
  const [salvando, setSalvando] = useState(false);
  const valor = salvo ? { ...salvo, ...edicoes } : null;
  const sujo = !!salvo && (Object.keys(edicoes) as (keyof Campos)[]).some((k) => JSON.stringify(edicoes[k]) !== JSON.stringify(salvo[k]));

  async function salvar() {
    if (!valor || !sujo || salvando) return;
    if (!valor.startMessage.trim()) {
      toast.error("Escreva a mensagem do /start");
      return;
    }
    const problema = valor.startBotoes.map(problemaDoBotao).find(Boolean);
    if (problema) {
      toast.error(problema);
      return;
    }
    setSalvando(true);
    try {
      const body: Partial<Campos> = { ...edicoes };
      if (body.startApagarAposSegundos !== undefined) body.startApagarAposSegundos = limitarApagar(body.startApagarAposSegundos);
      const r = await fetch(`/api/bots/${botId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        toast.error(d.error || "Não deu para salvar");
        return;
      }
      await onSaved();
      setEdicoes({});
      toast.success("Mensagem de /start salva e valendo");
    } catch {
      toast.error("Sem conexão. Tente de novo.");
    } finally {
      setSalvando(false);
    }
  }

  return {
    valor,
    sujo,
    salvando,
    salvar,
    mudar: (c: Partial<Campos>) => setEdicoes((e) => ({ ...e, ...c })),
    descartar: () => setEdicoes({}),
  };
}
export type StartForm = ReturnType<typeof useStartMessage>;

export function StartMessageCampos({
  botId,
  form,
  midias,
  planos,
  etapas,
  onEnviada,
}: {
  botId: string;
  form: StartForm;
  midias: MidiaItem[] | null;
  planos: PlanoBotao[];
  /** etapas que um botão pode abrir */
  etapas: EtapaBotao[];
  onEnviada: (m: MidiaItem) => void;
}) {
  const v = form.valor;
  if (!v) return null;
  return (
    // durante o salvar, trava os campos: o que fosse digitado se perderia ao recarregar
    <fieldset disabled={form.salvando} className="min-w-0 space-y-5">
      <div>
        <Label>Mídia</Label>
        <MidiaPicker
          botId={botId}
          midias={midias}
          value={v.startMediaId}
          onChange={(id) => form.mudar({ startMediaId: id })}
          onEnviada={onEnviada}
        />
        {v.startMediaId ? null : (
          <p className="mt-1.5 text-2xs text-fg-4">
            Uma foto ou um vídeo, guardado no cofre. Vídeo acima de 49 MB é diminuído no navegador. Os efeitos da mídia aparecem depois que você escolher.
          </p>
        )}
      </div>
      <div>
        <Label>Mensagem</Label>
        <EmojiTextArea formatar rows={6} style={{ fieldSizing: "content", minHeight: 150, maxHeight: 420 }} value={v.startMessage} onChange={(e) => form.mudar({ startMessage: e.target.value })} />
        {v.startMediaId && v.startMessage.length > 1024 ? (
          <p className="mt-1.5 text-2xs text-amber-300">
            Com mais de 1024 caracteres, o texto não cabe na legenda e sai numa mensagem separada, depois da mídia.
          </p>
        ) : null}
      </div>
      {v.startMediaId ? (
        <div>
          <Label>Efeitos da mídia</Label>
          <ProtecaoMidia
            value={{ spoiler: v.startSpoiler, protegerConteudo: v.startProtegerConteudo, apagarAposSegundos: v.startApagarAposSegundos }}
            onChange={(p) =>
              form.mudar({
                ...(p.spoiler !== undefined ? { startSpoiler: p.spoiler } : {}),
                ...(p.protegerConteudo !== undefined ? { startProtegerConteudo: p.protegerConteudo } : {}),
                ...(p.apagarAposSegundos !== undefined ? { startApagarAposSegundos: p.apagarAposSegundos } : {}),
              })
            }
          />
        </div>
      ) : null}
      <div>
        <Label>Animação quando a mensagem chega</Label>
        <div role="group" aria-label="Animação quando a mensagem chega" className="flex flex-wrap gap-1.5">
          {[null, ...EFEITO_IDS].map((id) => {
            const on = v.startEfeito === id;
            return (
              <button
                key={id ?? "nenhum"}
                type="button"
                aria-pressed={on}
                onClick={() => form.mudar({ startEfeito: id })}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors ${
                  on ? "border-accent/40 bg-accent/10 text-accent" : "border-line-strong text-fg-2 hover:border-white/25 hover:text-fg"
                }`}
              >
                {id ? (
                  <>
                    <span className="text-base leading-none">{EFEITOS[id].emoji}</span> {EFEITOS[id].nome}
                  </>
                ) : (
                  "Nenhuma"
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <Label>Botões</Label>
        <BotoesEditor value={v.startBotoes} onChange={(startBotoes) => form.mudar({ startBotoes })} planos={planos} etapas={etapas} />
      </div>
    </fieldset>
  );
}

export function StartMessageSalvar({ form }: { form: StartForm }) {
  return (
    <div className="flex items-center justify-end gap-3">
      <span className="text-2xs text-fg-4">
        {form.sujo ? <span className="text-amber-300">● alterações não salvas</span> : "Ao salvar, vale na hora"}
      </span>
      <Button size="sm" onClick={() => void form.salvar()} loading={form.salvando} disabled={!form.sujo || !form.valor?.startMessage.trim()}>
        Salvar mensagem
      </Button>
    </div>
  );
}

export function StartMessagePreview({
  botId,
  form,
  midias,
  planos,
  botName,
}: {
  botId: string;
  form: StartForm;
  midias: MidiaItem[] | null;
  planos: PlanoBotao[];
  botName: string;
}) {
  const v = form.valor;
  const m = v?.startMediaId ? midias?.find((x) => x.id === v.startMediaId) : undefined;
  return (
    <TelegramPreview
      botName={botName}
      texto={v?.startMessage ?? ""}
      midia={v?.startMediaId ? { id: m?.id, tipo: m?.tipo ?? "photo", nome: m?.nome ?? "mídia" } : null}
      botoes={(v?.startBotoes ?? [])
        .filter((b) => b.tipo !== "plano" || planos.find((p) => p.id === b.planId)?.isActive !== false)
        .map((b) => ({ texto: rotuloBotao(b, planos), tipo: b.tipo }))}
      spoiler={v?.startSpoiler}
      protegida={v?.startProtegerConteudo}
      apagarEm={v?.startApagarAposSegundos}
      efeito={efeitoDe(v?.startEfeito)?.emoji}
      avatar={<BotAvatar botId={botId} name={botName} size={32} />}
    />
  );
}

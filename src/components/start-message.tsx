"use client";

/** Mensagem padrão do /start: a mesma em Configurações e no Fluxo do bot. Salvar vale na hora (não tem rascunho). */
import { useState } from "react";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { toast } from "@/components/feedback";
import { limitarApagar, MidiaPicker, ProtecaoMidia, type MidiaItem } from "@/components/midia-picker";
import { TelegramPreview } from "@/components/telegram-preview";
import { Button, Label } from "@/components/ui";

export type StartConfig = {
  startMessage: string;
  startMediaId: string | null;
  startSpoiler: boolean;
  startProtegerConteudo: boolean;
  startApagarAposSegundos: number | null;
  ctaEnabled: boolean;
  ctaText: string;
};
type Campos = Omit<StartConfig, "ctaEnabled" | "ctaText">;

/** Edições por cima do que está salvo. `onSaved` deve recarregar `salvo`. */
export function useStartMessage(botId: string, salvo: StartConfig | null, onSaved: () => Promise<unknown>) {
  const [edicoes, setEdicoes] = useState<Partial<Campos>>({});
  const [salvando, setSalvando] = useState(false);
  const valor = salvo ? { ...salvo, ...edicoes } : null;
  const sujo = !!salvo && (Object.keys(edicoes) as (keyof Campos)[]).some((k) => edicoes[k] !== salvo[k]);

  async function salvar() {
    if (!valor || !sujo || salvando) return;
    if (!valor.startMessage.trim()) {
      toast.error("Escreva a mensagem do /start");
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
  onEnviada,
}: {
  botId: string;
  form: StartForm;
  midias: MidiaItem[] | null;
  onEnviada: (m: MidiaItem) => void;
}) {
  const v = form.valor;
  if (!v) return null;
  return (
    // durante o salvar, trava os campos: o que fosse digitado se perderia ao recarregar
    <fieldset disabled={form.salvando} className="min-w-0 space-y-4">
      <div>
        <Label>Mídia</Label>
        <MidiaPicker
          botId={botId}
          midias={midias}
          value={v.startMediaId}
          onChange={(id) => form.mudar({ startMediaId: id })}
          onEnviada={onEnviada}
        />
        <p className="mt-1.5 text-2xs text-fg-4">Uma foto ou um vídeo. Vídeo acima de 49 MB é diminuído no navegador antes de subir. O arquivo enviado fica guardado no cofre, na pasta “avulsas”.</p>
      </div>
      <div>
        <Label>Mensagem</Label>
        <EmojiTextArea rows={5} value={v.startMessage} onChange={(e) => form.mudar({ startMessage: e.target.value })} />
        {v.startMediaId && v.startMessage.length > 1024 ? (
          <p className="mt-1.5 text-2xs text-amber-300">
            Com mais de 1024 caracteres, o texto não cabe na legenda e sai numa mensagem separada, depois da mídia.
          </p>
        ) : null}
      </div>
      {v.startMediaId ? (
        <div>
          <Label>Proteção da mídia</Label>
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

export function StartMessagePreview({ form, midias, botName }: { form: StartForm; midias: MidiaItem[] | null; botName: string }) {
  const v = form.valor;
  const m = v?.startMediaId ? midias?.find((x) => x.id === v.startMediaId) : undefined;
  return (
    <TelegramPreview
      botName={botName}
      texto={v?.startMessage ?? ""}
      midia={v?.startMediaId ? { id: m?.id, tipo: m?.tipo ?? "photo", nome: m?.nome ?? "mídia" } : null}
      botoes={v?.ctaEnabled ? [{ texto: v.ctaText || "Ver planos" }] : []}
    />
  );
}

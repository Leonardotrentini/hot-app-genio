"use client";

import { EmojiTextArea } from "@/components/emoji-textarea";
import { EscolherDesconto } from "@/components/escolher-desconto";
import { MidiaPicker, type MidiaItem } from "@/components/midia-picker";
import { corpoDoPainel, daBiblioteca, enviadoDireto, MAX_ETAPAS, tambemUsadaEm } from "@/lib/recuperacao-editor";
import { useEffect, useState } from "react";
import { Button, Card, Input, Label, Select } from "@/components/ui";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";

type Step = {
  id: string;
  when: "after_pix" | "after_expiry";
  delayMinutes: number;
  text: string;
  mediaUrl?: string | null;
  mediaType?: "photo" | "video" | null;
  /** mídia da Biblioteca */
  mediaId?: string | null;
  spoiler: boolean;
  protegerConteudo: boolean;
  pixButtons: boolean;
  showPlans: boolean;
  discountPct?: number | null;
};
type Config = { enabled: boolean; steps: Step[] };

type Unit = "min" | "h" | "d";
const UNIT_MIN: Record<Unit, number> = { min: 1, h: 60, d: 1440 };

function splitDelay(m: number): { value: number; unit: Unit } {
  if (m > 0 && m % 1440 === 0) return { value: m / 1440, unit: "d" };
  if (m > 0 && m % 60 === 0) return { value: m / 60, unit: "h" };
  return { value: m, unit: "min" };
}

function whenLabel(s: Step) {
  const { value, unit } = splitDelay(s.delayMinutes);
  const u = unit === "min" ? "min" : unit === "h" ? (value === 1 ? "hora" : "horas") : value === 1 ? "dia" : "dias";
  if (s.when === "after_expiry") return s.delayMinutes === 0 ? "Quando o PIX vencer" : `${value} ${u} após vencer`;
  return `${value} ${u} após gerar o PIX`;
}

const newId = () => `etapa_${Math.random().toString(36).slice(2, 8)}`;

export function PixRecoveryEditor({
  botId,
  botName,
  otherBots,
  onClose,
}: {
  botId: string;
  botName: string;
  otherBots: { id: string; name: string }[];
  onClose?: () => void;
}) {
  const [config, setConfig] = useState<Config | null>(null);
  const [saved, setSaved] = useState(true);
  const [versao, setVersao] = useState<string | null>(null);
  const [midias, setMidias] = useState<MidiaItem[] | null>(null);
  /** onde o fluxo já usa cada mídia */
  const [usos, setUsos] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/bots/${botId}/recovery`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setConfig(d.config);
        setSaved(Boolean(d.saved));
        setVersao(d.versao ?? null);
        setMidias(d.midias ?? []);
        setUsos(d.usos ?? {});
      })
      .catch(() => alive && setMsg("Falha ao carregar"));
    return () => {
      alive = false;
    };
  }, [botId]);

  if (!config) return <p className="mt-8 text-sm text-fg-3">Carregando recuperação…</p>;

  const steps = config.steps;
  const ordered = [...steps].sort(
    (a, b) => (a.when === b.when ? a.delayMinutes - b.delayMinutes : a.when === "after_pix" ? -1 : 1),
  );

  function update(id: string, patch: Partial<Step>) {
    setConfig((c) => (c ? { ...c, steps: c.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : c));
  }

  function addStep() {
    setConfig((c) =>
      c
        ? {
            ...c,
            steps: [
              ...c.steps,
              {
                id: newId(),
                when: "after_expiry",
                delayMinutes: 1440,
                text: "Oi {nome}, ainda dá tempo 😘",
                spoiler: true,
                protegerConteudo: true,
                pixButtons: false,
                showPlans: true,
                discountPct: null,
              },
            ],
          }
        : c,
    );
  }

  async function copyFrom(otherId: string) {
    if (!otherId) return;
    const d = await fetch(`/api/bots/${otherId}/recovery`).then((r) => r.json());
    if (!d?.config) return;
    // a mídia da Biblioteca só vale no bot que a importou
    const comMidia = d.config.steps.filter((s: Step) => s.mediaId).length;
    setConfig({ ...d.config, steps: d.config.steps.map((s: Step) => ({ ...s, id: newId(), mediaId: null })) });
    setMsg(
      `Etapas copiadas. ${comMidia ? `${comMidia} tinham mídia da Biblioteca do outro bot: escolha a mídia delas aqui. ` : ""}Clique em Salvar para trocar as etapas deste bot por estas.`,
    );
  }

  async function upload(stepId: string, file: File) {
    const mime = file.type || "application/octet-stream";
    if (!mime.startsWith("image/") && !mime.startsWith("video/")) {
      setMsg("Use foto (JPG, PNG, WEBP) ou vídeo (MP4)");
      return;
    }
    setUploading(stepId);
    try {
      const signRes = await fetch("/api/uploads/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime, size: file.size }),
      });
      const sign = await signRes.json();
      if (!signRes.ok) {
        setMsg(sign.error || "Falha no upload");
        return;
      }
      const { error } = await createSupabaseBrowser()
        .storage.from("previas-media")
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: mime, upsert: false });
      if (error) {
        setMsg(error.message || "Falha ao enviar arquivo");
        return;
      }
      update(stepId, enviadoDireto(sign.url, sign.mediaType === "video" ? "video" : "photo"));
    } catch {
      setMsg("Falha no upload");
    } finally {
      setUploading(null);
    }
  }

  async function save() {
    if (!config) return;
    setSaving(true);
    setMsg("");
    const res = await fetch(`/api/bots/${botId}/recovery`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpoDoPainel(config, versao)),
    });
    const d = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setMsg(d.error || "Erro ao salvar");
      return;
    }
    setConfig(d.config);
    setSaved(true);
    setVersao(d.versao ?? null);
    setMsg("Recuperação salva ✅ Vale para os próximos PIX gerados.");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {onClose ? <h2 className="text-lg font-semibold text-white">Recuperação de PIX · {botName}</h2> : null}
          <p className="text-sm text-fg-2">
            Começa quando alguém gera um PIX e não paga. Para sozinha se a pessoa pagar ou gerar outro PIX.
            {!saved ? " (usando o padrão — salve para personalizar)" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
            />
            Ativa
          </label>
          {otherBots.length ? (
            <Select value="" onChange={(e) => void copyFrom(e.target.value)} style={{ width: "auto" }}>
              <option value="">Copiar de outro bot…</option>
              {otherBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          ) : null}
          {onClose ? (
            <Button variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          ) : null}
          <Button onClick={() => void save()} disabled={saving || uploading !== null}>
            {saving ? "Salvando..." : "Salvar"}
          </Button>
        </div>
      </div>

      {msg ? <p className={`text-sm ${msg.startsWith("Recuperação salva") ? "text-accent" : "text-red-300"}`}>{msg}</p> : null}

      <p className="text-xs text-fg-3">
        O PIX vale 30 min. Etapas “após gerar o PIX” só saem enquanto ele não venceu. Variáveis: {"{valor}"},{" "}
        {"{plano}"}, {"{nome}"}. Aceita negrito com &lt;b&gt;texto&lt;/b&gt;.
      </p>

      <div className="space-y-3">
        {ordered.map((s, i) => {
          const d = splitDelay(s.delayMinutes);
          const repetida = tambemUsadaEm(s, ordered, usos);
          return (
            <Card key={s.id} className={config.enabled ? "" : "opacity-60"}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="text-sm font-medium text-white">
                  <span className="mr-2 rounded bg-white/10 px-2 py-0.5 text-xs">{i + 1}</span>
                  {whenLabel(s)}
                  {s.showPlans && s.discountPct ? (
                    <span className="ml-2 rounded bg-amber-400/15 px-2 py-0.5 text-xs text-amber-300">
                      {s.discountPct}% off
                    </span>
                  ) : null}
                </div>
                <Button
                  variant="danger"
                  onClick={() => setConfig({ ...config, steps: steps.filter((x) => x.id !== s.id) })}
                >
                  Remover
                </Button>
              </div>

              <div className="grid gap-3 md:grid-cols-[1fr_110px_120px]">
                <div>
                  <Label>Quando</Label>
                  <Select
                    value={s.when}
                    onChange={(e) => update(s.id, { when: e.target.value as Step["when"] })}
                  >
                    <option value="after_pix">Depois de gerar o PIX</option>
                    <option value="after_expiry">Depois que o PIX vencer</option>
                  </Select>
                </div>
                <div>
                  <Label>Esperar</Label>
                  <Input
                    type="number"
                    min={0}
                    value={d.value}
                    onChange={(e) =>
                      update(s.id, { delayMinutes: Math.max(0, Number(e.target.value) || 0) * UNIT_MIN[d.unit] })
                    }
                  />
                </div>
                <div>
                  <Label>&nbsp;</Label>
                  <Select
                    value={d.unit}
                    onChange={(e) => update(s.id, { delayMinutes: d.value * UNIT_MIN[e.target.value as Unit] })}
                  >
                    <option value="min">minutos</option>
                    <option value="h">horas</option>
                    <option value="d">dias</option>
                  </Select>
                </div>
              </div>

              <div className="mt-3">
                <Label>Mensagem</Label>
                <EmojiTextArea rows={3} value={s.text} onChange={(e) => update(s.id, { text: e.target.value })} />
              </div>

              <div className="mt-3">
                <Label>Mídia</Label>
                <MidiaPicker
                  botId={botId}
                  midias={midias}
                  value={s.mediaId ?? null}
                  onChange={(id) => update(s.id, daBiblioteca(id))}
                  direto={{
                    url: s.mediaUrl ?? null,
                    tipo: s.mediaType ?? null,
                    enviando: uploading === s.id,
                    onArquivo: (f) => void upload(s.id, f),
                  }}
                />
                {repetida.length ? (
                  <p className="mt-1.5 text-xs text-amber-300/90">Também usada em: {repetida.join("; ")}.</p>
                ) : null}
              </div>
              {s.mediaUrl || s.mediaId ? (
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-fg">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={s.spoiler}
                      onChange={(e) => update(s.id, { spoiler: e.target.checked })}
                    />
                    Spoiler (só aparece ao tocar)
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={s.protegerConteudo}
                      onChange={(e) => update(s.id, { protegerConteudo: e.target.checked })}
                    />
                    Proteger (sem encaminhar nem salvar)
                  </label>
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-fg">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={s.pixButtons}
                    onChange={(e) => update(s.id, { pixButtons: e.target.checked })}
                  />
                  Botões “Já paguei” e “Copiar PIX” + código
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={s.showPlans}
                    onChange={(e) => update(s.id, { showPlans: e.target.checked })}
                  />
                  Mostrar planos (gera PIX novo)
                </label>
              </div>
              <div className="mt-3">
                <Label>Desconto</Label>
                <EscolherDesconto
                  valor={s.showPlans ? s.discountPct || 0 : 0}
                  onChange={(v) => update(s.id, { discountPct: v || null, ...(v ? { showPlans: true } : {}) })}
                />
                <p className="mt-1.5 text-xs text-fg-3">
                  {s.showPlans && s.discountPct
                    ? s.pixButtons && s.when === "after_pix"
                      ? "Os planos vão com o preço menor e geram um PIX novo. O PIX antigo, com o valor cheio, também aparece: desmarque “Já paguei” para mostrar só o desconto."
                      : "Os planos vão com o preço menor e geram um PIX novo com esse valor."
                    : "Ao escolher um desconto, “Mostrar planos” é marcado sozinho."}
                </p>
              </div>
              {s.pixButtons && s.when === "after_expiry" ? (
                <p className="mt-2 text-xs text-amber-300/80">
                  Depois de vencer o PIX não vale mais, então os botões do PIX não aparecem. Use “Mostrar planos”.
                </p>
              ) : null}
            </Card>
          );
        })}
      </div>

      <Button variant="secondary" onClick={addStep} disabled={steps.length >= MAX_ETAPAS}>
        ＋ Adicionar etapa ({steps.length} de {MAX_ETAPAS})
      </Button>
    </div>
  );
}

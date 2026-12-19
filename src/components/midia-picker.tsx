"use client";

/** Escolha de mídia da Biblioteca (guardada no canal-cofre) e opções de proteção dela. */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Film, Image as ImageIcon, Lock, Plus, Search, Sparkles, Timer, Upload, X } from "lucide-react";
import { Button, EmptyState, Input, Spinner } from "@/components/ui";
import { toast } from "@/components/feedback";
import { enviarUmaMidia } from "@/lib/media/enviar-um";
import { Sheet } from "@/components/overlays";

export type MidiaItem = { id: string; pasta: string; nome: string; tipo: string; ordem: number };

/** Quantas miniaturas aparecem por vez: cada foto é baixada do Telegram. */
const POR_VEZ = 24;

function Miniatura({ midia }: { midia: { id: string; tipo: string } }) {
  const [falhou, setFalhou] = useState(false);
  const Icone = midia.tipo === "video" ? Film : midia.tipo === "photo" ? ImageIcon : FileText;
  // vídeo fica só com o ícone: a prévia baixaria o arquivo inteiro
  if (midia.tipo !== "photo" || falhou) {
    return (
      <span className="flex h-full w-full items-center justify-center bg-white/[0.04] text-fg-4">
        <Icone className="h-5 w-5" strokeWidth={1.5} />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/media/${midia.id}/preview`} alt="" loading="lazy" onError={() => setFalhou(true)} className="h-full w-full object-cover" />
  );
}

const OPCAO =
  "flex h-14 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-sm text-fg-2 transition-colors hover:border-white/25 hover:bg-white/[0.03] hover:text-fg";

export function MidiaPicker({
  botId,
  midias,
  value,
  onChange,
  onEnviada,
}: {
  botId: string;
  /** mídias prontas do bot; null = carregando */
  midias: MidiaItem[] | null;
  value: string | null;
  onChange: (id: string | null) => void;
  /** arquivo novo pronto no cofre: acrescente em `midias` */
  onEnviada: (m: MidiaItem) => void;
}) {
  const [fase, setFase] = useState<"subindo" | "cofre" | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  async function enviar(file: File) {
    try {
      const m = await enviarUmaMidia(botId, file, setFase);
      onEnviada(m);
      // se a pessoa já saiu desta mensagem, o arquivo só entra na lista
      if (montado.current) onChange(m.id);
      toast.success(montado.current ? "Arquivo no cofre e escolhido. Falta salvar a mensagem." : `${m.nome} já está no cofre`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no envio");
    } finally {
      setFase(null);
    }
  }

  const [aberto, setAberto] = useState(false);
  const atual = value ? midias?.find((m) => m.id === value) : undefined;
  const tipo = atual?.tipo === "video" ? "Vídeo" : atual?.tipo === "photo" ? "Foto" : "Documento";

  return (
    <>
      <input
        ref={arquivo}
        type="file"
        accept="video/*,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void enviar(f);
        }}
      />
      {fase ? (
        <div role="status" className="flex h-14 items-center justify-center gap-2.5 rounded-lg border border-line-strong bg-field text-sm text-fg-2">
          <Spinner /> {fase === "subindo" ? "Enviando o arquivo…" : "Guardando no cofre do Telegram…"}
        </div>
      ) : value ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-lg border border-line-strong bg-field p-2">
          <span className="h-12 w-12 shrink-0 overflow-hidden rounded-md">
            <Miniatura key={atual?.id ?? "sem"} midia={atual ?? { id: value, tipo: "none" }} />
          </span>
          <div className="min-w-[8rem] flex-1">
            <div className="truncate text-sm text-fg">{atual?.nome ?? (midias ? "Mídia indisponível" : "Carregando…")}</div>
            <div className="truncate text-xs text-fg-3">
              {atual ? `${tipo} · ${atual.pasta || "sem pasta"}` : midias ? "Não está pronta na Biblioteca deste bot" : ""}
            </div>
          </div>
          <Button type="button" size="sm" variant="secondary" onClick={() => setAberto(true)}>
            Trocar
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => arquivo.current?.click()}>
            <Upload className="h-3.5 w-3.5" /> Enviar outra
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} aria-label="Remover mídia">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => setAberto(true)} className={OPCAO}>
            <Plus className="h-4 w-4" /> Escolher do cofre
          </button>
          <button type="button" onClick={() => arquivo.current?.click()} className={OPCAO}>
            <Upload className="h-4 w-4" /> Enviar do computador
          </button>
        </div>
      )}
      <Sheet
        open={aberto}
        onClose={() => setAberto(false)}
        title="Mídias do cofre"
        description="Fotos e vídeos prontos na Biblioteca deste bot."
        width={600}
      >
        <Grade
          midias={midias}
          value={value}
          onPick={(id) => {
            onChange(id);
            setAberto(false);
          }}
        />
      </Sheet>
    </>
  );
}

function Grade({ midias, value, onPick }: { midias: MidiaItem[] | null; value: string | null; onPick: (id: string) => void }) {
  const [pasta, setPasta] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [limite, setLimite] = useState(POR_VEZ);
  const pastas = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of midias ?? []) c.set(m.pasta, (c.get(m.pasta) ?? 0) + 1);
    return [...c];
  }, [midias]);
  const q = busca.trim().toLowerCase();
  const lista = (midias ?? []).filter((m) => (pasta === null || m.pasta === pasta) && (!q || m.nome.toLowerCase().includes(q)));

  if (!midias) return <p className="py-10 text-center text-sm text-fg-3">Carregando mídias…</p>;
  if (!midias.length) {
    return (
      <EmptyState
        icon={<ImageIcon className="h-4 w-4" />}
        title="Nenhuma mídia pronta"
        description="Envie pela Biblioteca ou poste a foto ou o vídeo no canal-cofre deste bot."
        action={
          <Link href="/library" target="_blank" className="text-sm text-accent hover:underline">
            Abrir a Biblioteca ↗
          </Link>
        }
      />
    );
  }
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-fg-4" />
        <Input
          style={{ paddingLeft: 34 }}
          placeholder="Buscar pelo nome"
          aria-label="Buscar mídia pelo nome"
          value={busca}
          onChange={(e) => {
            setBusca(e.target.value);
            setLimite(POR_VEZ);
          }}
        />
      </div>
      {pastas.length > 1 ? (
        <div className="flex flex-wrap gap-1.5">
          {[[null, midias.length] as const, ...pastas].map(([p, n]) => (
            <button
              key={p === null ? "todas" : `pasta:${p}`}
              type="button"
              aria-pressed={pasta === p}
              onClick={() => {
                setPasta(p);
                setLimite(POR_VEZ);
              }}
              className={`h-7 rounded-full border px-2.5 text-xs transition-colors ${
                pasta === p ? "border-accent/40 bg-accent/10 text-accent" : "border-line-strong text-fg-2 hover:border-white/20 hover:text-fg"
              }`}
            >
              {p === null ? "Todas" : p || "sem pasta"} <span className="tabular-nums opacity-60">{n}</span>
            </button>
          ))}
        </div>
      ) : null}
      {lista.length === 0 ? <p className="py-8 text-center text-sm text-fg-3">Nenhuma mídia encontrada.</p> : null}
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
        {lista.slice(0, limite).map((m) => {
          const on = m.id === value;
          return (
            <button key={m.id} type="button" aria-pressed={on} title={m.nome} onClick={() => onPick(m.id)} className="group min-w-0 text-left">
              <span
                className={`relative block aspect-square overflow-hidden rounded-lg border transition-colors ${
                  on ? "border-accent ring-2 ring-accent/30" : "border-line group-hover:border-white/30"
                }`}
              >
                <Miniatura midia={m} />
                {on ? (
                  <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-fg">
                    <Check className="h-3 w-3" />
                  </span>
                ) : null}
              </span>
              <span className="mt-1 block truncate text-2xs text-fg-3 group-hover:text-fg-2">{m.nome}</span>
            </button>
          );
        })}
      </div>
      {lista.length > limite ? (
        <Button type="button" size="sm" variant="secondary" className="w-full" onClick={() => setLimite(limite + POR_VEZ)}>
          Mostrar mais ({lista.length - limite})
        </Button>
      ) : null}
    </div>
  );
}

/** Tempo sugerido quando liga "Apagar após". */
const APAGAR_PADRAO_S = 25;

/** Segundos digitados → o que a API aceita (5 s a 1 h). */
export const limitarApagar = (s: number | null) => (s === null ? null : Math.min(3600, Math.max(5, Math.round(s))));

export type Protecao = { spoiler: boolean; protegerConteudo: boolean; apagarAposSegundos: number | null };

export function ProtecaoMidia({ value, onChange }: { value: Protecao; onChange: (p: Partial<Protecao>) => void }) {
  return (
    <>
      <div className="grid gap-3 rounded-lg border border-line px-3 py-3 sm:grid-cols-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
          <Switch checked={value.spoiler} onChange={(v) => onChange({ spoiler: v })} />
          <Sparkles className="h-3.5 w-3.5 text-fg-3" /> Spoiler (faíscas)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
          <Switch checked={value.protegerConteudo} onChange={(v) => onChange({ protegerConteudo: v })} />
          <Lock className="h-3.5 w-3.5 text-fg-3" /> Proteger conteúdo
        </label>
        <div className="flex items-center gap-2 text-xs text-fg-2">
          <Switch
            checked={value.apagarAposSegundos !== null}
            onChange={(v) => onChange({ apagarAposSegundos: v ? APAGAR_PADRAO_S : null })}
          />
          <Timer className="h-3.5 w-3.5 shrink-0 text-fg-3" /> <span className="whitespace-nowrap">Apagar após</span>
          <Input
            type="number"
            min={5}
            max={3600}
            style={{ width: 72 }}
            className="shrink-0 text-xs"
            disabled={value.apagarAposSegundos === null}
            value={value.apagarAposSegundos === null ? APAGAR_PADRAO_S : value.apagarAposSegundos || ""}
            onChange={(e) => onChange({ apagarAposSegundos: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            aria-label="Segundos até apagar"
          />
          s
        </div>
      </div>
      <p className="mt-1.5 text-2xs text-fg-4">
        Spoiler vale para foto e vídeo. Proteger bloqueia encaminhar e salvar (e o print na maioria dos celulares).
        Apagar conta a partir do envio (5 s a 1 h) e tira só a mídia com a legenda; botões e planos continuam no chat.
      </p>
    </>
  );
}

/** Interruptor liga/desliga. */
export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-white/15"}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : ""}`}
      />
    </button>
  );
}

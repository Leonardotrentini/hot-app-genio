"use client";

/** Escolha de mídia da Biblioteca (guardada no canal-cofre) e opções de proteção dela. */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Film, Image as ImageIcon, Lock, Play, Plus, Search, Sparkles, Timer, Upload, X } from "lucide-react";
import { Button, EmptyState, Input, Spinner } from "@/components/ui";
import { toast } from "@/components/feedback";
import { dentroDaPasta, pastasDaGrade } from "@/lib/media/pastas";
import { enviarUmaMidia, type FaseEnvio } from "@/lib/media/enviar-um";
import { Sheet } from "@/components/overlays";
import { usePreviaFlutuante } from "@/components/previa-flutuante";

export type MidiaItem = { id: string; pasta: string; nome: string; tipo: string; ordem: number; duracaoSeg?: number | null };

/** Quantas miniaturas aparecem por vez: cada foto é baixada do Telegram. */
const POR_VEZ = 24;

const duracao = (seg: number | null | undefined) => (seg ? `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}` : "");

/** capa: mostra um quadro do vídeo. Na grade não, porque a 1ª capa de cada vídeo passa pelo canal-cofre. */
function Miniatura({ midia, capa }: { midia: { id: string; tipo: string; duracaoSeg?: number | null }; capa?: boolean }) {
  const [falhou, setFalhou] = useState(false);
  const [semVideo, setSemVideo] = useState(false);
  const video = midia.tipo === "video";
  const Icone = video ? Film : midia.tipo === "photo" ? ImageIcon : FileText;
  const comImagem = !falhou && (midia.tipo === "photo" || (video && capa));
  return (
    <span className="relative block h-full w-full">
      {comImagem ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/media/${midia.id}/${video ? "miniatura" : "preview"}`}
          alt=""
          loading="lazy"
          onError={() => setFalhou(true)}
          className="h-full w-full object-cover"
        />
      ) : video && capa && !semVideo ? (
        // sem capa guardada: o navegador mostra o 1º quadro (o Telegram só entrega vídeo de até 20 MB)
        <video src={`/api/media/${midia.id}/preview#t=0.5`} preload="metadata" muted playsInline onError={() => setSemVideo(true)} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center bg-white/[0.04] text-fg-4">
          <Icone className="h-5 w-5" strokeWidth={1.5} />
        </span>
      )}
      {video ? <SeloVideo seg={midia.duracaoSeg} /> : null}
    </span>
  );
}

function SeloVideo({ seg }: { seg?: number | null }) {
  return (
    <span className="absolute right-0.5 bottom-0.5 flex items-center gap-0.5 rounded bg-black/70 px-1 py-px text-2xs leading-tight text-white tabular-nums">
      <Play className="h-2 w-2 fill-current" aria-label="Vídeo" /> {duracao(seg)}
    </span>
  );
}

const OPCAO =
  "flex h-14 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-sm text-fg-2 transition-colors hover:border-white/25 hover:bg-white/[0.03] hover:text-fg";

const ACEITA = "video/*,image/jpeg,image/png,image/webp";

const textoFase = (f: FaseEnvio) =>
  f.fase === "comprimindo"
    ? `Diminuindo o vídeo para caber no Telegram… ${f.pct ?? 0}%`
    : f.fase === "subindo"
      ? "Enviando o arquivo…"
      : "Guardando no cofre do Telegram…";

/** Envia arquivos do computador, um depois do outro. `pronta` só é chamada se a tela ainda está aberta. */
function useEnvio(botId: string, opts: { onEnviada: (m: MidiaItem) => void; pronta: (m: MidiaItem) => void }) {
  const [andamento, setAndamento] = useState<string | null>(null);
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  async function enviar(arquivos: File[]) {
    const ok: MidiaItem[] = [];
    for (const [i, file] of arquivos.entries()) {
      // saiu da tela: o que já subiu fica no cofre, o resto não é enviado
      if (!montado.current) break;
      const prefixo = arquivos.length > 1 ? `${i + 1} de ${arquivos.length} · ` : "";
      try {
        const m = await enviarUmaMidia(botId, file, (f) => setAndamento(prefixo + textoFase(f)));
        ok.push(m);
        opts.onEnviada(m);
        if (montado.current) opts.pronta(m);
      } catch (e) {
        toast.error(arquivos.length > 1 ? `${file.name}: não enviado` : "Arquivo não enviado", {
          descricao: e instanceof Error ? e.message : "Falha no envio",
        });
      }
    }
    setAndamento(null);
    if (!ok.length) return;
    const quais = ok.length === 1 ? ok[0].nome : `${ok.length} arquivos`;
    toast.success(montado.current ? `${quais}: no cofre e ${ok.length === 1 ? "escolhido" : "escolhidos"}. Falta salvar.` : `${quais}: já no cofre`);
  }
  return { andamento, enviar };
}

function Andamento({ texto }: { texto: string }) {
  return (
    <div role="status" className="flex min-h-14 items-center justify-center gap-2.5 rounded-lg border border-line-strong bg-field px-3 py-2 text-sm text-fg-2">
      <Spinner /> {texto}
    </div>
  );
}

const CAIXA = "flex flex-wrap items-center gap-x-2 gap-y-2 rounded-lg border border-line-strong bg-field p-2";
const QUADRO = "h-16 w-16 shrink-0 overflow-hidden rounded-md";
const nomeComPasta = (m: MidiaItem) => (m.pasta ? `${m.pasta} · ${m.nome}` : m.nome);

/** Arquivo enviado direto pelo painel, fora da Biblioteca. */
export type ArquivoDireto = {
  url: string | null;
  tipo: "photo" | "video" | null;
  enviando: boolean;
  onArquivo: (f: File) => void;
};

function EscolhidaDireta({ url, tipo, children }: { url: string; tipo: ArquivoDireto["tipo"]; children: React.ReactNode }) {
  return (
    <div className={CAIXA}>
      <a href={url} target="_blank" rel="noreferrer" className={`relative ${QUADRO}`} aria-label="Abrir o arquivo">
        {tipo === "video" ? (
          <>
            <video src={url} preload="metadata" muted className="h-full w-full object-cover" />
            <SeloVideo />
          </>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
        )}
      </a>
      <div className="min-w-[8rem] flex-1">
        <div className="text-sm text-fg">Arquivo enviado pelo painel</div>
        <div className="text-xs text-fg-3">{tipo === "video" ? "Vídeo" : "Foto"} · fora da Biblioteca</div>
      </div>
      {children}
    </div>
  );
}

function Escolhida({ id, midias, children }: { id: string; midias: MidiaItem[] | null; children: React.ReactNode }) {
  const atual = midias?.find((m) => m.id === id);
  const { eventos, previa } = usePreviaFlutuante();
  const tipo = atual?.tipo === "video" ? "Vídeo" : atual?.tipo === "photo" ? "Foto" : "Documento";
  return (
    <div className={CAIXA}>
      {previa}
      <span {...eventos(atual)} className={QUADRO}>
        <Miniatura capa key={atual?.id ?? "sem"} midia={atual ?? { id, tipo: "none" }} />
      </span>
      <div className="min-w-[8rem] flex-1">
        <div className="truncate text-sm text-fg" title={atual ? nomeComPasta(atual) : undefined}>
          {atual ? nomeComPasta(atual) : midias ? "Mídia indisponível" : "Carregando…"}
        </div>
        <div className="truncate text-xs text-fg-3">
          {atual ? [tipo, duracao(atual.duracaoSeg)].filter(Boolean).join(" · ") : midias ? "Não está pronta na Biblioteca deste bot" : ""}
        </div>
      </div>
      {children}
    </div>
  );
}

function Opcoes({ onCofre, onComputador, rotulo = "Escolher do cofre" }: { onCofre: () => void; onComputador: () => void; rotulo?: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <button type="button" onClick={onCofre} className={OPCAO}>
        <Plus className="h-4 w-4" /> {rotulo}
      </button>
      <button type="button" onClick={onComputador} className={OPCAO}>
        <Upload className="h-4 w-4" /> Enviar do computador
      </button>
    </div>
  );
}

export function MidiaPicker({
  botId,
  midias,
  value,
  onChange,
  onEnviada,
  direto,
}: {
  botId: string;
  /** mídias prontas do bot; null = carregando */
  midias: MidiaItem[] | null;
  value: string | null;
  onChange: (id: string | null) => void;
  /** arquivo novo pronto no cofre: acrescente em `midias` */
  onEnviada?: (m: MidiaItem) => void;
  /** o arquivo do computador é enviado por quem usa, sem passar pela Biblioteca */
  direto?: ArquivoDireto;
}) {
  const { andamento, enviar } = useEnvio(botId, { onEnviada: (m) => onEnviada?.(m), pronta: (m) => onChange(m.id) });
  const arquivo = useRef<HTMLInputElement>(null);
  const [aberto, setAberto] = useState(false);
  const espera = direto?.enviando ? "Enviando o arquivo…" : andamento;
  const acoes = (
    <>
      <Button type="button" size="sm" variant="secondary" onClick={() => setAberto(true)}>
        {value || !direto ? "Trocar" : "Escolher da Biblioteca"}
      </Button>
      <Button type="button" size="sm" variant="secondary" onClick={() => arquivo.current?.click()}>
        <Upload className="h-3.5 w-3.5" /> {direto ? "Enviar arquivo" : "Enviar outra"}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} aria-label="Remover mídia">
        <X className="h-3.5 w-3.5" /> {direto ? "Remover" : null}
      </Button>
    </>
  );

  return (
    <>
      <input
        ref={arquivo}
        type="file"
        accept={ACEITA}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (direto) direto.onArquivo(f);
          else void enviar([f]);
        }}
      />
      {espera ? (
        <Andamento texto={espera} />
      ) : value ? (
        <Escolhida id={value} midias={midias}>
          {acoes}
        </Escolhida>
      ) : direto?.url ? (
        <EscolhidaDireta url={direto.url} tipo={direto.tipo}>
          {acoes}
        </EscolhidaDireta>
      ) : (
        <Opcoes onCofre={() => setAberto(true)} onComputador={() => arquivo.current?.click()} rotulo={direto ? "Escolher da Biblioteca" : undefined} />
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
          value={value ? [value] : []}
          onPick={(id) => {
            onChange(id);
            setAberto(false);
          }}
        />
      </Sheet>
    </>
  );
}

/** Como o MidiaPicker, para várias mídias em ordem. */
export function MidiasPicker({
  botId,
  midias,
  value,
  max,
  onChange,
  onEnviada,
  onEnviando,
  onAbrirCofre,
}: {
  botId: string;
  midias: MidiaItem[] | null;
  value: string[];
  max: number;
  onChange: (fn: (atual: string[]) => string[]) => void;
  onEnviada: (m: MidiaItem) => void;
  /** há arquivo subindo: quem usa deve segurar o "Salvar" */
  onEnviando: (sim: boolean) => void;
  /** hora de buscar mídias novas (ex.: vídeo recém-postado no canal-cofre) */
  onAbrirCofre: () => void;
}) {
  const { andamento, enviar } = useEnvio(botId, {
    onEnviada,
    pronta: (m) => onChange((l) => (l.includes(m.id) || l.length >= max ? l : [...l, m.id])),
  });
  const arquivo = useRef<HTMLInputElement>(null);
  const [aberto, setAberto] = useState(false);
  const vagas = max - value.length;

  async function enviarVarios(lista: File[]) {
    if (lista.length > vagas) toast.error(`Cabem até ${max} mídias por bônus`, { descricao: `Vou enviar só ${vagas} destes arquivos.` });
    onEnviando(true);
    try {
      await enviar(lista.slice(0, vagas));
    } finally {
      onEnviando(false);
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={arquivo}
        type="file"
        multiple
        accept={ACEITA}
        className="hidden"
        onChange={(e) => {
          const lista = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (lista.length) void enviarVarios(lista);
        }}
      />
      {value.map((id) => (
        <Escolhida key={id} id={id} midias={midias}>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange((l) => l.filter((x) => x !== id))} aria-label="Remover mídia">
            <X className="h-3.5 w-3.5" />
          </Button>
        </Escolhida>
      ))}
      {andamento ? (
        <Andamento texto={andamento} />
      ) : vagas > 0 ? (
        <Opcoes
          onCofre={() => {
            onAbrirCofre();
            setAberto(true);
          }}
          onComputador={() => arquivo.current?.click()}
        />
      ) : null}
      <Sheet
        open={aberto}
        onClose={() => setAberto(false)}
        title="Mídias do cofre"
        description={`Escolha até ${max}. Elas são enviadas na ordem em que você marcar.`}
        width={600}
        footer={
          <Button type="button" onClick={() => setAberto(false)}>
            Pronto ({value.length})
          </Button>
        }
      >
        <Grade
          midias={midias}
          value={value}
          numerar
          onPick={(id) => onChange((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= max ? l : [...l, id]))}
        />
      </Sheet>
    </div>
  );
}

function Grade({
  midias,
  value,
  onPick,
  numerar,
}: {
  midias: MidiaItem[] | null;
  value: string[];
  onPick: (id: string) => void;
  /** mostra a posição de envio em vez do ✓ */
  numerar?: boolean;
}) {
  const [pasta, setPasta] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [limite, setLimite] = useState(POR_VEZ);
  const { eventos, previa } = usePreviaFlutuante();
  const pastas = useMemo(() => {
    return pastasDaGrade(midias ?? []);
  }, [midias]);
  const q = busca.trim().toLowerCase();
  const lista = (midias ?? []).filter((m) => (pasta === null || dentroDaPasta(m.pasta, pasta)) && (!q || m.nome.toLowerCase().includes(q)));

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
      {previa}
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
          const pos = value.indexOf(m.id);
          const on = pos >= 0;
          return (
            <button key={m.id} type="button" aria-pressed={on} {...eventos(m)} onClick={() => onPick(m.id)} className="group min-w-0 text-left">
              <span
                className={`relative block aspect-square overflow-hidden rounded-lg border transition-colors ${
                  on ? "border-accent ring-2 ring-accent/30" : "border-line group-hover:border-white/30"
                }`}
              >
                <Miniatura midia={m} />
                {on ? (
                  <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-2xs font-semibold text-accent-fg">
                    {numerar ? pos + 1 : <Check className="h-3 w-3" />}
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
  const apagar = value.apagarAposSegundos;
  return (
    <div className="divide-y divide-line rounded-lg border border-line">
      <LinhaOpcao
        icone={Sparkles}
        titulo="Faíscas (spoiler)"
        ajuda="Chega coberta e só aparece quando a pessoa toca."
        checked={value.spoiler}
        onChange={(v) => onChange({ spoiler: v })}
      />
      <LinhaOpcao
        icone={Lock}
        titulo="Proteger conteúdo"
        ajuda="Sem encaminhar nem salvar (e sem print na maioria dos celulares)."
        checked={value.protegerConteudo}
        onChange={(v) => onChange({ protegerConteudo: v })}
      />
      <LinhaOpcao
        icone={Timer}
        titulo="Apagar sozinha"
        ajuda="Some com a legenda. Botões e planos continuam no chat."
        checked={apagar !== null}
        onChange={(v) => onChange({ apagarAposSegundos: v ? APAGAR_PADRAO_S : null })}
      >
        {apagar !== null ? (
          <label className="mt-2 flex items-center gap-2 text-xs text-fg-2">
            Depois de
            <Input
              type="number"
              min={5}
              max={3600}
              style={{ width: 76 }}
              value={apagar || ""}
              onChange={(e) => onChange({ apagarAposSegundos: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
              aria-label="Segundos até apagar"
            />
            segundos <span className="text-fg-4">(5 a 3600)</span>
          </label>
        ) : null}
      </LinhaOpcao>
    </div>
  );
}

function LinhaOpcao({
  icone: Icone,
  titulo,
  ajuda,
  checked,
  onChange,
  children,
}: {
  icone: typeof Lock;
  titulo: string;
  ajuda: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <Icone className={`mt-0.5 h-4 w-4 shrink-0 ${checked ? "text-accent" : "text-fg-4"}`} strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-fg">{titulo}</div>
        <div className="text-2xs text-fg-4">{ajuda}</div>
        {children}
      </div>
      <Switch checked={checked} onChange={onChange} label={titulo} />
    </div>
  );
}

/** Interruptor liga/desliga. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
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

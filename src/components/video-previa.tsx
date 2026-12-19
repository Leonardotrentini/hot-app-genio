"use client";

/** Vídeo tocando como no chat do Telegram: sozinho, sem som e em repetição. */
import { useRef, useState } from "react";
import { Film, Volume2, VolumeX } from "lucide-react";
import { toast } from "@/components/feedback";
import { guardarPrevia, previaLocal } from "@/lib/media/previa-navegador";

export function VideoPrevia({ id, nome }: { id: string; nome: string }) {
  const [src, setSrc] = useState(() => previaLocal(id) ?? `/api/media/${id}/preview`);
  const [estado, setEstado] = useState<"carregando" | "ok" | "falhou">("carregando");
  const [mudo, setMudo] = useState(true);
  const arquivo = useRef<HTMLInputElement>(null);

  async function escolher(file: File) {
    const salvar = guardarPrevia(id, file, { sempre: true });
    setSrc(previaLocal(id)!);
    setEstado("carregando");
    if (!(await salvar)) toast.error("A prévia só vai aparecer nesta aba", { descricao: "Não deu para guardar a cópia dela." });
  }

  if (estado === "falhou") {
    return (
      <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 bg-[#0f1923] px-4 text-center text-[#8a9bab]">
        <Film className="h-7 w-7" strokeWidth={1.5} />
        <span className="max-w-full truncate text-xs text-[#e9edf0]">{nome}</span>
        <span className="text-2xs leading-snug">
          O Telegram não deixa o painel baixar este vídeo (limite de 20 MB). Para o cliente ele chega normal.
        </span>
        <input
          ref={arquivo}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void escolher(f);
          }}
        />
        <button
          type="button"
          onClick={() => arquivo.current?.click()}
          className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
        >
          Escolher o mesmo arquivo para ver aqui
        </button>
      </div>
    );
  }

  return (
    <div className="relative bg-[#0f1923]">
      {estado === "carregando" ? (
        <div className="flex aspect-[4/3] w-full items-center justify-center text-2xs text-[#6d7f8f]">Carregando o vídeo…</div>
      ) : null}
      <video
        key={src}
        src={src}
        autoPlay
        loop
        muted={mudo}
        playsInline
        preload="auto"
        aria-label={nome}
        onLoadedData={() => setEstado("ok")}
        onError={() => setEstado("falhou")}
        className={`max-h-[480px] w-full object-contain ${estado === "ok" ? "block" : "absolute inset-0 h-px opacity-0"}`}
      />
      {estado === "ok" ? (
        <button
          type="button"
          onClick={() => setMudo((m) => !m)}
          aria-label={mudo ? "Ligar o som" : "Desligar o som"}
          className="absolute top-2 left-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
        >
          {mudo ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
      ) : null}
    </div>
  );
}

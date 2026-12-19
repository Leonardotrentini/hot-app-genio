"use client";

/** Prévia grande ao lado do item quando o mouse para em cima dele. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VideoPrevia } from "@/components/video-previa";

type Midia = { id: string; tipo: string; nome: string; pasta?: string };

const LARGURA = 260;
const ALTURA = 440;
/** Só passar por cima não abre (nem baixa) nada. */
const ESPERA_MS = 250;

export function usePreviaFlutuante() {
  const [aberta, setAberta] = useState<{ midia: Midia; x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function fechar() {
    clearTimeout(timer.current);
    setAberta(null);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!aberta) return;
    const sumir = () => setAberta(null);
    window.addEventListener("scroll", sumir, true);
    return () => window.removeEventListener("scroll", sumir, true);
  }, [aberta]);

  /** Coloque no elemento que abre a prévia. */
  const eventos = (midia: Midia | undefined) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      // no toque não existe "passar por cima"
      if (e.pointerType !== "mouse" || !midia || (midia.tipo !== "photo" && midia.tipo !== "video")) return;
      const el = e.currentTarget;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const r = el.getBoundingClientRect();
        const cabeEsquerda = r.left - LARGURA - 12 >= 8;
        const x = cabeEsquerda ? r.left - LARGURA - 12 : Math.min(r.right + 12, window.innerWidth - LARGURA - 8);
        setAberta({ midia, x, y: Math.max(8, Math.min(r.top, window.innerHeight - ALTURA - 8)) });
      }, ESPERA_MS);
    },
    onPointerLeave: fechar,
    onPointerDown: fechar,
  });

  const previa = aberta
    ? createPortal(
        <div
          style={{ left: aberta.x, top: aberta.y, width: LARGURA }}
          className="animate-menu-in pointer-events-none fixed z-[66] overflow-hidden rounded-xl border border-line-strong bg-surface-2 shadow-[var(--shadow-pop)]"
        >
          {aberta.midia.tipo === "video" ? (
            <VideoPrevia key={aberta.midia.id} id={aberta.midia.id} nome={aberta.midia.nome} compacta />
          ) : (
            <Foto key={aberta.midia.id} id={aberta.midia.id} />
          )}
          <div className="px-3 py-2">
            <div className="truncate text-xs text-fg">{aberta.midia.nome}</div>
            {aberta.midia.pasta ? <div className="truncate text-2xs text-fg-4">{aberta.midia.pasta}</div> : null}
          </div>
        </div>,
        document.body,
      )
    : null;

  return { eventos, previa };
}

function Foto({ id }: { id: string }) {
  const [estado, setEstado] = useState<"carregando" | "ok" | "falhou">("carregando");
  return (
    <div className="bg-[#0f1923]">
      {estado !== "ok" ? (
        <div className="flex aspect-[4/3] items-center justify-center text-2xs text-[#6d7f8f]">
          {estado === "falhou" ? "Não deu para abrir a foto" : "Carregando a foto…"}
        </div>
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/media/${id}/preview`}
        alt=""
        onLoad={() => setEstado("ok")}
        onError={() => setEstado("falhou")}
        className={`max-h-[380px] w-full object-contain ${estado === "ok" ? "block" : "hidden"}`}
      />
    </div>
  );
}

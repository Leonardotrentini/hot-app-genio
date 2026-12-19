"use client";

import { useState, useSyncExternalStore } from "react";

// Versão da foto por bot: muda a URL depois de "Trocar foto", em todas as telas abertas.
const versoes = new Map<string, number>();
const ouvintes = new Set<() => void>();
function assinar(fn: () => void) {
  ouvintes.add(fn);
  return () => {
    ouvintes.delete(fn);
  };
}

/** Chame depois de trocar a foto do bot: os avatares dele buscam a foto nova. */
export function fotoDoBotMudou(botId: string) {
  versoes.set(botId, Date.now());
  ouvintes.forEach((fn) => fn());
}

/** Avatar do bot: a foto de perfil do Telegram ou, sem foto (ou se falhar), a inicial do nome. */
export function BotAvatar({ botId, name, size = 40, cor }: { botId: string; name: string; size?: number; cor?: string }) {
  const versao = useSyncExternalStore(assinar, () => versoes.get(botId) ?? 0, () => 0);
  const src = `/api/bots/${botId}/photo${versao ? `?v=${versao}` : ""}`;
  const [carregada, setCarregada] = useState("");
  const [falhou, setFalhou] = useState("");
  const ini = name.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 1).toUpperCase() || "B";
  return (
    <span
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        ...(cor ? { background: `linear-gradient(135deg, ${cor}55, ${cor}18)`, boxShadow: `inset 0 0 0 1px ${cor}40` } : {}),
      }}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl font-semibold text-fg ${
        cor ? "" : "bg-gradient-to-br from-white/[0.12] to-white/[0.03] ring-1 ring-white/10"
      }`}
    >
      {ini}
      {falhou === src ? null : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          alt=""
          src={src}
          onLoad={() => setCarregada(src)}
          onError={() => setFalhou(src)}
          className={`absolute inset-0 h-full w-full object-cover ${carregada === src ? "" : "opacity-0"}`}
        />
      )}
    </span>
  );
}

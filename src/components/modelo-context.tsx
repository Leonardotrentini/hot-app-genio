"use client";

/**
 * Filtro global de modelo sem recarregar a página: trocar grava o cookie (lido pelas APIs)
 * e remonta só o conteúdo da tela, que busca os dados de novo. A sidebar fica onde está.
 */
import { createContext, Fragment, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { lerModeloCookie, salvarModeloCookie } from "@/components/modelo-cookie";

type Ctx = { atual: string; versao: number; trocar: (v: string) => void };

const ModeloCtx = createContext<Ctx>({ atual: "", versao: 0, trocar: () => undefined });

export function ModeloProvider({ children }: { children: ReactNode }) {
  // valor do cookie no primeiro render do cliente (no servidor: "")
  const inicial = useSyncExternalStore(
    () => () => {},
    lerModeloCookie,
    () => "",
  );
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);

  function trocar(v: string) {
    salvarModeloCookie(v);
    setEscolhido(v);
    setVersao((n) => n + 1);
  }

  return <ModeloCtx.Provider value={{ atual: escolhido ?? inicial, versao, trocar }}>{children}</ModeloCtx.Provider>;
}

export function useModelo() {
  return useContext(ModeloCtx);
}

/** Remonta o conteúdo da página quando a modelo muda. */
export function ModeloScope({ children }: { children: ReactNode }) {
  const { versao } = useModelo();
  return <Fragment key={versao}>{children}</Fragment>;
}

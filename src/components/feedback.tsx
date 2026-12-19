"use client";

/**
 * Feedback do sistema sem bloquear o navegador:
 *  - toast("Salvo") / toast.success / toast.error / toast.info
 *  - await confirmar({ titulo, descricao, acao, perigo })  → boolean
 *  - await pedirTexto({ titulo, rotulo, valor })           → string | null
 *  - await escolher({ titulo, opcoes })                    → value | null
 * Monte <FeedbackHost /> uma vez (layout raiz).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";

/* ------------------------------------------------------------------ */
/* store mínimo                                                        */
/* ------------------------------------------------------------------ */

function criarStore<T>(inicial: T) {
  let estado = inicial;
  const ouvintes = new Set<() => void>();
  return {
    get: () => estado,
    set(fn: (s: T) => T) {
      estado = fn(estado);
      ouvintes.forEach((l) => l());
    },
    subscribe(l: () => void) {
      ouvintes.add(l);
      return () => ouvintes.delete(l);
    },
  };
}

/* ------------------------------------------------------------------ */
/* toasts                                                              */
/* ------------------------------------------------------------------ */

type ToastTom = "success" | "error" | "info" | "neutral";
type ToastItem = { id: number; tom: ToastTom; titulo: string; descricao?: string; acao?: { rotulo: string; onClick: () => void } };
type ToastOpts = { descricao?: string; acao?: { rotulo: string; onClick: () => void }; duracao?: number };

const SEM_TOASTS: ToastItem[] = [];
const toasts = criarStore<ToastItem[]>(SEM_TOASTS);
let seq = 0;

function remover(id: number) {
  toasts.set((l) => l.filter((t) => t.id !== id));
}

function push(tom: ToastTom, titulo: string, opts: ToastOpts = {}) {
  const id = ++seq;
  toasts.set((l) => [...l.slice(-3), { id, tom, titulo, descricao: opts.descricao, acao: opts.acao }]);
  const dur = opts.duracao ?? (tom === "error" ? 7000 : 4000);
  if (dur > 0) setTimeout(() => remover(id), dur);
  return id;
}

export const toast = Object.assign((titulo: string, opts?: ToastOpts) => push("neutral", titulo, opts), {
  success: (titulo: string, opts?: ToastOpts) => push("success", titulo, opts),
  error: (titulo: string, opts?: ToastOpts) => push("error", titulo, opts),
  info: (titulo: string, opts?: ToastOpts) => push("info", titulo, opts),
  dismiss: remover,
});

const TOAST_ICON: Record<ToastTom, ReactNode> = {
  success: <CheckCircle2 className="h-4 w-4 text-emerald-300" />,
  error: <XCircle className="h-4 w-4 text-red-300" />,
  info: <Info className="h-4 w-4 text-sky-300" />,
  neutral: <CheckCircle2 className="h-4 w-4 text-fg-3" />,
};

function Toaster() {
  const lista = useSyncExternalStore(toasts.subscribe, toasts.get, () => SEM_TOASTS);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
    >
      {lista.map((t) => (
        <div
          key={t.id}
          role={t.tom === "error" ? "alert" : "status"}
          className="animate-toast-in pointer-events-auto flex items-start gap-3 rounded-xl border border-line-strong bg-surface-2/95 p-3.5 shadow-[var(--shadow-pop)] backdrop-blur-xl"
        >
          <span className="mt-px shrink-0">{TOAST_ICON[t.tom]}</span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium break-words text-fg">{t.titulo}</div>
            {t.descricao ? <div className="mt-0.5 text-xs break-words text-fg-3">{t.descricao}</div> : null}
          </div>
          {t.acao ? (
            <button
              onClick={() => {
                t.acao!.onClick();
                remover(t.id);
              }}
              className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-accent hover:bg-accent/10"
            >
              {t.acao.rotulo}
            </button>
          ) : null}
          <button
            onClick={() => remover(t.id)}
            aria-label="Fechar aviso"
            className="-m-1 shrink-0 rounded-md p-1 text-fg-4 hover:bg-white/[0.06] hover:text-fg-2"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* diálogos (confirmar / pedir texto / escolher)                       */
/* ------------------------------------------------------------------ */

type DialogoBase = { titulo: string; descricao?: ReactNode; acao?: string; cancelar?: string; perigo?: boolean };
type Dialogo =
  | (DialogoBase & { tipo: "confirmar"; resolve: (v: boolean) => void })
  | (DialogoBase & {
      tipo: "texto";
      rotulo?: string;
      valor?: string;
      placeholder?: string;
      multilinha?: boolean;
      resolve: (v: string | null) => void;
    })
  | (DialogoBase & { tipo: "escolher"; opcoes: { value: string; label: string }[]; resolve: (v: string | null) => void });

const dialogos = criarStore<Dialogo | null>(null);

export function confirmar(opts: DialogoBase): Promise<boolean> {
  return new Promise((resolve) => dialogos.set(() => ({ ...opts, tipo: "confirmar", resolve })));
}

export function pedirTexto(
  opts: DialogoBase & { rotulo?: string; valor?: string; placeholder?: string; multilinha?: boolean },
): Promise<string | null> {
  return new Promise((resolve) => dialogos.set(() => ({ ...opts, tipo: "texto", resolve })));
}

export function escolher(opts: DialogoBase & { opcoes: { value: string; label: string }[] }): Promise<string | null> {
  return new Promise((resolve) => dialogos.set(() => ({ ...opts, tipo: "escolher", resolve })));
}

function DialogHost() {
  const d = useSyncExternalStore(dialogos.subscribe, dialogos.get, () => null);
  const [texto, setTexto] = useState("");
  const [escolha, setEscolha] = useState("");
  const confirmRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [chave, setChave] = useState(d);

  // reinicia os campos quando abre um diálogo novo (padrão "ajustar estado na renderização")
  if (d !== chave) {
    setChave(d);
    if (d?.tipo === "texto") setTexto(d.valor ?? "");
    if (d?.tipo === "escolher") setEscolha(d.opcoes[0]?.value ?? "");
  }

  function fechar(ok: boolean) {
    if (!d) return;
    if (d.tipo === "confirmar") d.resolve(ok);
    else if (d.tipo === "texto") d.resolve(ok ? texto : null);
    else d.resolve(ok ? escolha || null : null);
    dialogos.set(() => null);
  }

  useEffect(() => {
    if (!d) return;
    const t = setTimeout(() => (d.tipo === "texto" ? inputRef.current?.select() : confirmRef.current?.focus()), 20);
    return () => clearTimeout(t);
  }, [d]);

  if (!d) return null;
  return (
    <Overlay onClose={() => fechar(false)}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dlg-titulo"
        className="animate-pop-in w-full max-w-[420px] rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--shadow-pop)]"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !(d.tipo === "texto" && d.multilinha && !e.ctrlKey && !e.metaKey)) {
            e.preventDefault();
            fechar(true);
          }
        }}
      >
        <div className="flex gap-3.5">
          {d.perigo ? (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-300 ring-1 ring-red-400/20">
              <AlertTriangle className="h-4 w-4" />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 id="dlg-titulo" className="text-lg font-semibold tracking-[-0.01em] text-fg">
              {d.titulo}
            </h2>
            {d.descricao ? <div className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-fg-2">{d.descricao}</div> : null}
          </div>
        </div>

        {d.tipo === "texto" ? (
          <div className="mt-4">
            {d.rotulo ? <label className="mb-1.5 block text-xs font-medium text-fg-2">{d.rotulo}</label> : null}
            {d.multilinha ? (
              <textarea
                ref={inputRef}
                value={texto}
                placeholder={d.placeholder}
                onChange={(e) => setTexto(e.target.value)}
                rows={4}
                className="w-full rounded-lg border border-line-strong bg-field px-3 py-2 text-sm text-fg outline-none placeholder:text-fg-4 focus:border-accent/60 focus:ring-[3px] focus:ring-accent/15"
              />
            ) : (
              <input
                ref={inputRef}
                value={texto}
                placeholder={d.placeholder}
                onChange={(e) => setTexto(e.target.value)}
                className="h-9 w-full rounded-lg border border-line-strong bg-field px-3 text-sm text-fg outline-none placeholder:text-fg-4 focus:border-accent/60 focus:ring-[3px] focus:ring-accent/15"
              />
            )}
            {d.multilinha ? <p className="mt-1.5 text-2xs text-fg-4">Ctrl+Enter para confirmar</p> : null}
          </div>
        ) : null}

        {d.tipo === "escolher" ? (
          <div className="mt-4 max-h-64 space-y-1 overflow-y-auto">
            {d.opcoes.map((o) => (
              <label
                key={o.value}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  escolha === o.value ? "border-accent/40 bg-accent/[0.06] text-fg" : "border-line text-fg-2 hover:bg-white/[0.03]"
                }`}
              >
                <input type="radio" name="dlg-escolha" checked={escolha === o.value} onChange={() => setEscolha(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
        ) : null}

        <div className="mt-6 flex justify-end gap-2">
          {d.tipo !== "confirmar" || d.cancelar !== "" ? (
            <button
              onClick={() => fechar(false)}
              className="h-9 rounded-lg border border-line-strong bg-white/[0.04] px-4 text-sm font-medium text-fg-2 transition-colors hover:bg-white/[0.08] hover:text-fg"
            >
              {d.cancelar || "Cancelar"}
            </button>
          ) : null}
          <button
            ref={confirmRef}
            onClick={() => fechar(true)}
            className={`h-9 rounded-lg px-4 text-sm font-medium transition-colors ${
              d.perigo ? "bg-red-500 text-white hover:bg-red-400" : "bg-white text-black hover:bg-white/90"
            }`}
          >
            {d.acao || "Confirmar"}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/* ------------------------------------------------------------------ */
/* overlay compartilhado (diálogo e sheet)                             */
/* ------------------------------------------------------------------ */

/** Painéis abertos, do mais antigo ao mais novo: Esc fecha só o último. */
const pilhaOverlays: symbol[] = [];

export function Overlay({
  children,
  onClose,
  align = "center",
}: {
  children: ReactNode;
  onClose: () => void;
  align?: "center" | "right";
}) {
  const montado = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const [eu] = useState(() => Symbol("overlay"));
  useEffect(() => {
    pilhaOverlays.push(eu);
    return () => {
      pilhaOverlays.splice(pilhaOverlays.indexOf(eu), 1);
    };
  }, [eu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || pilhaOverlays[pilhaOverlays.length - 1] !== eu) return;
      // o próximo painel da pilha não pode fechar com a mesma tecla
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = antes;
    };
  }, [onClose, eu]);

  if (!montado) return null;
  return createPortal(
    <div className={`fixed inset-0 z-[60] flex ${align === "center" ? "items-center justify-center p-4" : "justify-end"}`}>
      <div onClick={onClose} className="animate-fade absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
      <div className={`relative ${align === "center" ? "flex w-full justify-center" : "h-full"}`}>{children}</div>
    </div>,
    document.body,
  );
}

export function FeedbackHost() {
  return (
    <>
      <Toaster />
      <DialogHost />
    </>
  );
}

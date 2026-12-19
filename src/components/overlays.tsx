"use client";

/** Painel lateral (Sheet) e menu de ações (⋯). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X } from "lucide-react";
import { Overlay } from "@/components/feedback";

/* ------------------------------------------------------------------ */
/* Sheet                                                               */
/* ------------------------------------------------------------------ */

export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** rodapé fixo (ex.: Cancelar / Salvar) */
  footer?: ReactNode;
  width?: number;
}) {
  if (!open) return null;
  return (
    <Overlay onClose={onClose} align="right">
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        style={{ width: `min(${width}px, 100vw)` }}
        className="animate-sheet-in flex h-full flex-col border-l border-line-strong bg-surface shadow-[var(--shadow-pop)]"
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-[-0.01em] text-fg">{title}</h2>
            {description ? <p className="mt-1 text-sm text-fg-3">{description}</p> : null}
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-white/[0.06] hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? (
          <footer className="flex items-center justify-end gap-2 border-t border-line bg-surface px-6 py-4">{footer}</footer>
        ) : null}
      </aside>
    </Overlay>
  );
}

/* ------------------------------------------------------------------ */
/* Menu de ações                                                       */
/* ------------------------------------------------------------------ */

export type MenuItem =
  | {
      label: ReactNode;
      onSelect: () => void;
      icon?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      hint?: ReactNode;
    }
  | "separator";

export function ActionMenu({
  items,
  label = "Mais ações",
  trigger,
  align = "end",
  className = "",
}: {
  items: MenuItem[];
  label?: string;
  trigger?: ReactNode;
  align?: "start" | "end";
  /** classes do botão quando há `trigger` próprio */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const alto = Math.min(items.length * 34 + 12, 360);
    const up = r.bottom + alto + 8 > window.innerHeight && r.top > alto;
    const largura = 208;
    const left = align === "end" ? Math.max(8, r.right - largura) : Math.min(r.left, window.innerWidth - largura - 8);
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left, up });
  }, [open, align, items.length]);

  useEffect(() => {
    if (!open) return;
    const fechar = (e: Event) => {
      if (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const els = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        const i = els.indexOf(document.activeElement as HTMLButtonElement);
        const n = e.key === "ArrowDown" ? (i + 1) % els.length : (i - 1 + els.length) % els.length;
        els[n]?.focus();
      }
    };
    document.addEventListener("mousedown", fechar);
    document.addEventListener("keydown", tecla);
    window.addEventListener("scroll", () => setOpen(false), { once: true, capture: true });
    window.addEventListener("resize", () => setOpen(false), { once: true });
    return () => {
      document.removeEventListener("mousedown", fechar);
      document.removeEventListener("keydown", tecla);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={
          trigger
            ? `inline-flex ${className}`
            : `flex h-8 w-8 items-center justify-center rounded-lg border border-line-strong text-fg-3 transition-colors hover:bg-white/[0.06] hover:text-fg ${
                open ? "bg-white/[0.06] text-fg" : "bg-white/[0.02]"
              }`
        }
      >
        {trigger ?? <MoreHorizontal className="h-4 w-4" />}
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={menu}
              role="menu"
              style={{ top: pos.top, left: pos.left, transform: pos.up ? "translateY(-100%)" : undefined }}
              className="animate-menu-in fixed z-[65] w-52 overflow-hidden rounded-xl border border-line-strong bg-surface-2 p-1 shadow-[var(--shadow-pop)]"
            >
              {items.map((it, i) =>
                it === "separator" ? (
                  <div key={i} className="my-1 h-px bg-line" />
                ) : (
                  <button
                    key={i}
                    role="menuitem"
                    disabled={it.disabled}
                    autoFocus={i === 0}
                    onClick={() => {
                      setOpen(false);
                      it.onSelect();
                    }}
                    className={`flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm outline-none transition-colors disabled:pointer-events-none disabled:opacity-40 ${
                      it.danger
                        ? "text-red-300 hover:bg-red-500/10 focus:bg-red-500/10"
                        : "text-fg-2 hover:bg-white/[0.06] hover:text-fg focus:bg-white/[0.06] focus:text-fg"
                    }`}
                  >
                    {it.icon ? <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-80">{it.icon}</span> : null}
                    <span className="flex-1 truncate">{it.label}</span>
                    {it.hint ? <span className="text-2xs text-fg-4">{it.hint}</span> : null}
                  </button>
                ),
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

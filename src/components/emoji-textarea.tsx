"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import { Input, TextArea } from "@/components/ui";

const CATEGORIES: { label: string; icon: string; emojis: string[] }[] = [
  {
    label: "Hot",
    icon: "🔥",
    emojis: [
      "🔥", "😈", "💋", "🥵", "💦", "🍑", "🍒", "🍆", "👅", "😏", "🤤", "😍", "😘", "🥰",
      "😳", "🙈", "👀", "🔞", "📸", "🎥", "🎬", "🛏️", "🛁", "👙", "👠", "💄", "🍓", "🌶️", "🍷",
    ],
  },
  {
    label: "Corações",
    icon: "❤️",
    emojis: [
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💕", "💞", "💓", "💗", "💖", "💘", "💝",
      "💟", "❣️", "💔", "💌", "😻", 
    ],
  },
  {
    label: "Rostos",
    icon: "😊",
    emojis: [
      "😊", "😉", "😜", "😋", "😇", "🤭", "😅", "😂", "🤣", "🥺", "😢", "😭", "😱", "🤯", "😎", "🤑",
      "🤩", "😴", "🙄", "😬", "🤫", "🤔", "😤", "😡", "🥳", "😌", "🙃", "😚", "😙", "🤗",
    ],
  },
  {
    label: "Mãos",
    icon: "👇",
    emojis: [
      "👇", "👉", "👆", "👈", "☝️", "👋", "🤙", "👌", "🤌", "✌️", "🤞", "🤟", "👍", "👎", "👏", "🙌",
      "🙏", "💪", "✍️", "🤝", 
    ],
  },
  {
    label: "Vendas",
    icon: "💰",
    emojis: [
      "💰", "💸", "💵", "💎", "👑", "🎁", "🏷️", "🛒", "🔓", "🔒", "🔑", "✅", "☑️", "❌", "⚠️", "🚨",
      "⏰", "⏳", "⌛", "📆", "🆕", "🆓", "🔝", "💯", "‼️", "❗", "❓", "➡️", "⬇️", "📲", "📩", "🔔",
    ],
  },
  {
    label: "Brilhos",
    icon: "✨",
    emojis: [
      "✨", "⭐", "🌟", "💫", "⚡", "🌙", "☀️", "🌈", "🎉", "🎊", "🥂", "🍾", "🌹", "🌸", "🦋", "🐰",
      "🐱", "😺", "🎀", "💅", "🎶", "📍", "🏖️",
    ],
  },
];

type Campo = HTMLTextAreaElement | HTMLInputElement;

/** Insere texto na posição do cursor de um campo controlado pelo React. */
function insertAtCursor(
  el: Campo,
  text: string,
  pos: { start: number; end: number } | null,
) {
  const len = el.value.length;
  const start = Math.min(pos?.start ?? el.selectionStart ?? len, len);
  const end = Math.min(pos?.end ?? el.selectionEnd ?? len, len);
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const setter = Object.getOwnPropertyDescriptor(el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(el, next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const caret = start + text.length;
  // o React pode re-renderizar depois e mover o cursor: reposiciona em seguida
  const place = () => {
    el.focus();
    el.setSelectionRange(caret, caret);
  };
  requestAnimationFrame(place);
  setTimeout(place, 30);
  return caret;
}

type Props = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

/** TextArea com uma caixinha de emojis (insere onde está o cursor). */
export const EmojiTextArea = forwardRef<HTMLTextAreaElement, Props>(function EmojiTextArea(
  props,
  forwardedRef,
) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  function setRefs(el: HTMLTextAreaElement | null) {
    innerRef.current = el;
    if (typeof forwardedRef === "function") forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
  }

  return (
    <CaixaEmojis campo={innerRef}>
      <TextArea ref={setRefs} {...props} className={`pr-11 ${props.className || ""}`} />
    </CaixaEmojis>
  );
});

/** Campo de uma linha com a mesma caixinha de emojis. */
export function EmojiInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const campo = useRef<HTMLInputElement | null>(null);
  const comRef = { ...props, ref: campo, style: { paddingRight: 44, ...props.style } };
  return (
    <CaixaEmojis campo={campo}>
      <Input {...comRef} />
    </CaixaEmojis>
  );
}

function CaixaEmojis({ campo, children }: { campo: React.RefObject<Campo | null>; children: React.ReactNode }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState(0);
  // última posição do cursor conhecida (o clique na caixinha não pode perdê-la)
  const posRef = useRef<{ start: number; end: number } | null>(null);

  function remember(e: React.SyntheticEvent) {
    const t = campo.current;
    if (!t || e.target !== t) return;
    posRef.current = { start: t.selectionStart ?? t.value.length, end: t.selectionEnd ?? t.value.length };
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    // captura: Esc fecha só a caixinha, não o painel onde o campo está
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative" onSelect={remember} onKeyUp={remember} onClick={remember}>
      {children}
      <button
        type="button"
        title="Emojis"
        aria-label="Inserir emoji"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        className={`absolute right-2 top-2 rounded-md px-1.5 py-0.5 text-lg leading-none transition hover:bg-white/10 ${
          open ? "bg-white/10" : ""
        }`}
      >
        😊
      </button>
      {open ? (
        <div className="absolute right-0 top-10 z-30 w-[300px] rounded-xl border border-line bg-field p-2 shadow-2xl">
          <div className="mb-2 flex gap-1 border-b border-line pb-2">
            {CATEGORIES.map((c, i) => (
              <button
                key={c.label}
                type="button"
                title={c.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCat(i)}
                className={`flex-1 rounded-md py-1 text-lg ${i === cat ? "bg-white/15" : "hover:bg-white/5"}`}
              >
                {c.icon}
              </button>
            ))}
          </div>
          <div className="mb-1 text-2xs uppercase tracking-wide text-fg-3">{CATEGORIES[cat].label}</div>
          <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
            {CATEGORIES[cat].emojis.map((em) => (
              <button
                key={em}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const el = campo.current;
                  if (!el) return;
                  const caret = insertAtCursor(el, em, posRef.current);
                  posRef.current = { start: caret, end: caret };
                }}
                className="rounded-md p-1 text-lg leading-none hover:bg-white/10"
              >
                {em}
              </button>
            ))}
          </div>
          <div className="mt-1 text-2xs text-fg-3">Clique para inserir onde está o cursor.</div>
        </div>
      ) : null}
    </div>
  );
}

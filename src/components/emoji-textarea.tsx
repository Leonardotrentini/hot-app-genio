"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import { TextArea } from "@/components/ui";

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

/** Insere texto na posição do cursor de um textarea controlado pelo React. */
function insertAtCursor(
  el: HTMLTextAreaElement,
  text: string,
  pos: { start: number; end: number } | null,
) {
  const len = el.value.length;
  const start = Math.min(pos?.start ?? el.selectionStart ?? len, len);
  const end = Math.min(pos?.end ?? el.selectionEnd ?? len, len);
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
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
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState(0);
  // última posição do cursor conhecida (o clique na caixinha não pode perdê-la)
  const posRef = useRef<{ start: number; end: number } | null>(null);

  function remember(e: React.SyntheticEvent<HTMLTextAreaElement>) {
    const t = e.currentTarget;
    posRef.current = { start: t.selectionStart, end: t.selectionEnd };
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function setRefs(el: HTMLTextAreaElement | null) {
    innerRef.current = el;
    if (typeof forwardedRef === "function") forwardedRef(el);
    else if (forwardedRef) forwardedRef.current = el;
  }

  return (
    <div ref={boxRef} className="relative">
      <TextArea
        ref={setRefs}
        {...props}
        onSelect={(e) => {
          remember(e);
          props.onSelect?.(e);
        }}
        onKeyUp={(e) => {
          remember(e);
          props.onKeyUp?.(e);
        }}
        onClick={(e) => {
          remember(e);
          props.onClick?.(e);
        }}
        className={`pr-11 ${props.className || ""}`}
      />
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
        <div className="absolute right-0 top-10 z-30 w-[300px] rounded-xl border border-white/10 bg-[#0b1220] p-2 shadow-2xl">
          <div className="mb-2 flex gap-1 border-b border-white/10 pb-2">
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
          <div className="mb-1 text-[11px] uppercase tracking-wide text-white/40">{CATEGORIES[cat].label}</div>
          <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
            {CATEGORIES[cat].emojis.map((em) => (
              <button
                key={em}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const el = innerRef.current;
                  if (!el) return;
                  const caret = insertAtCursor(el, em, posRef.current);
                  posRef.current = { start: caret, end: caret };
                }}
                className="rounded-md p-1 text-xl leading-none hover:bg-white/10"
              >
                {em}
              </button>
            ))}
          </div>
          <div className="mt-1 text-[11px] text-white/40">Clique para inserir onde está o cursor.</div>
        </div>
      ) : null}
    </div>
  );
});

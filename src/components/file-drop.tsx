"use client";

/** Campo de arquivo com estilo: clicar ou arrastar. Substitui o <input type="file"> cru. */
import { forwardRef, useRef, useState, type InputHTMLAttributes } from "react";
import { FileUp, Paperclip, X } from "lucide-react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & {
  /** texto principal */
  label?: string;
  /** texto auxiliar (formatos, tamanho) */
  hint?: string;
  /** versão de uma linha (para formulários densos) */
  compact?: boolean;
  className?: string;
};

export const FileDrop = forwardRef<HTMLInputElement, Props>(function FileDrop(
  { label, hint, compact = false, className = "", onChange, multiple, disabled, ...rest },
  ref,
) {
  const interno = useRef<HTMLInputElement | null>(null);
  const [nomes, setNomes] = useState<string[]>([]);
  const [sobre, setSobre] = useState(false);

  function setRefs(el: HTMLInputElement | null) {
    interno.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  }

  function aoMudar(e: React.ChangeEvent<HTMLInputElement>) {
    setNomes([...(e.target.files ?? [])].map((f) => f.name));
    onChange?.(e);
  }

  function limpar(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const el = interno.current;
    if (!el) return;
    el.value = "";
    setNomes([]);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const resumo = nomes.length === 0 ? null : nomes.length === 1 ? nomes[0] : `${nomes.length} arquivos selecionados`;

  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setSobre(true);
      }}
      onDragLeave={() => setSobre(false)}
      onDrop={() => setSobre(false)}
      className={`group relative flex cursor-pointer items-center rounded-lg border border-dashed transition-colors ${
        disabled ? "pointer-events-none opacity-50" : ""
      } ${
        sobre
          ? "border-accent/60 bg-accent/[0.05]"
          : resumo
            ? "border-line-strong bg-white/[0.02]"
            : "border-white/15 hover:border-white/25 hover:bg-white/[0.02]"
      } ${compact ? "h-10 gap-2.5 px-3" : "flex-col justify-center gap-2 px-4 py-6 text-center"} ${className}`}
    >
      {/* o input cobre a área toda: clicar e soltar arquivos funcionam nativamente */}
      <input
        {...rest}
        ref={setRefs}
        type="file"
        multiple={multiple}
        disabled={disabled}
        onChange={aoMudar}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      {compact ? (
        <>
          {resumo ? <Paperclip className="h-4 w-4 shrink-0 text-accent" /> : <FileUp className="h-4 w-4 shrink-0 text-fg-3" />}
          <span className={`min-w-0 flex-1 truncate text-xs ${resumo ? "text-fg" : "text-fg-3"}`}>
            {resumo ?? label ?? "Escolher arquivo"}
            {!resumo && hint ? <span className="ml-1.5 text-fg-4">· {hint}</span> : null}
          </span>
          {resumo ? (
            <button
              type="button"
              onClick={limpar}
              aria-label="Remover arquivo"
              className="relative z-10 rounded p-0.5 text-fg-4 hover:bg-white/[0.08] hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </>
      ) : (
        <>
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-white/[0.03] text-fg-3 transition-colors group-hover:text-accent">
            <FileUp className="h-4 w-4" />
          </span>
          <span className="text-sm text-fg">{resumo ?? label ?? (multiple ? "Arraste arquivos ou clique" : "Arraste um arquivo ou clique")}</span>
          {hint && !resumo ? <span className="text-xs text-fg-4">{hint}</span> : null}
        </>
      )}
    </label>
  );
});

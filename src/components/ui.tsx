import { forwardRef, ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* Superfícies                                                         */
/* ------------------------------------------------------------------ */

export function Card({
  children,
  className = "",
  flush = false,
}: {
  children: ReactNode;
  className?: string;
  /** sem padding interno (para tabelas e listas que encostam na borda) */
  flush?: boolean;
}) {
  return (
    <div
      className={`rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)] ${
        flush ? "overflow-hidden" : "p-5"
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className = "",
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mb-4 flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-sm font-medium text-white/90">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] text-white/45">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Métricas                                                            */
/* ------------------------------------------------------------------ */

export function Stat({
  label,
  value,
  hint,
  icon,
  emphasis = false,
}: {
  label: string;
  value: string | number;
  hint?: ReactNode;
  icon?: ReactNode;
  /** destaca a métrica principal da tela */
  emphasis?: boolean;
}) {
  return (
    <Card className={emphasis ? "relative overflow-hidden" : ""}>
      {emphasis ? (
        <div
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-accent/10 blur-2xl"
        />
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] text-white/50">{label}</div>
        {icon ? <div className={emphasis ? "text-accent" : "text-white/30"}>{icon}</div> : null}
      </div>
      <div className="mt-3 text-[26px] leading-none font-semibold tracking-[-0.02em] text-white tabular-nums">
        {value}
      </div>
      {hint ? <div className="mt-2 text-xs text-white/40">{hint}</div> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Botões                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "accent";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-white text-black hover:bg-white/90 shadow-[inset_0_-1px_0_rgb(0_0_0/0.15)]",
  accent: "bg-accent text-accent-fg hover:bg-accent-strong",
  secondary: "border border-line-strong bg-white/[0.04] text-white/90 hover:bg-white/[0.08] hover:text-white",
  ghost: "text-white/60 hover:bg-white/[0.06] hover:text-white",
  danger: "border border-red-400/20 bg-red-500/10 text-red-300 hover:bg-red-500/20",
};

export function Button({
  children,
  variant = "primary",
  size = "md",
  loading = false,
  className = "",
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
}) {
  const sizes = size === "sm" ? "h-8 px-3 text-[13px] gap-1.5" : "h-9 px-4 text-sm gap-2";
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45 ${sizes} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent opacity-70 ${className}`}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Campos                                                              */
/* ------------------------------------------------------------------ */

const FIELD =
  "w-full rounded-lg border border-line-strong bg-field px-3 text-sm text-white placeholder:text-white/25 outline-none transition-[border-color,box-shadow] duration-150 hover:border-white/20 focus:border-accent/60 focus:ring-[3px] focus:ring-accent/15 disabled:opacity-50";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const isBox = props.type === "checkbox" || props.type === "radio";
  if (isBox) return <input {...props} />;
  return <input {...props} className={`${FIELD} h-9 ${props.className || ""}`} />;
}

export const TextArea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function TextArea(props, ref) {
    return <textarea ref={ref} {...props} className={`${FIELD} py-2 leading-relaxed ${props.className || ""}`} />;
  },
);

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`${FIELD} h-9 cursor-pointer appearance-none bg-[url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='16'%20height='16'%20viewBox='0%200%2024%2024'%20fill='none'%20stroke='%23ffffff66'%20stroke-width='2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='m6%209%206%206%206-6'/%3E%3C/svg%3E")] bg-[length:16px] bg-[position:right_10px_center] bg-no-repeat pr-9 ${props.className || ""}`}
    />
  );
}

export function Label({ children }: { children: ReactNode }) {
  return <label className="mb-1.5 block text-[13px] font-medium text-white/60">{children}</label>;
}

/* ------------------------------------------------------------------ */
/* Cabeçalho de página                                                 */
/* ------------------------------------------------------------------ */

export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? (
          <div className="mb-1.5 text-[11px] font-medium tracking-[0.08em] text-white/35 uppercase">{eyebrow}</div>
        ) : null}
        <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.02em] text-white">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-white/45">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Badges, estados vazios, carregamento                                */
/* ------------------------------------------------------------------ */

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "accent";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-white/[0.06] text-white/65 ring-white/10",
  success: "bg-emerald-400/10 text-emerald-300 ring-emerald-400/20",
  warning: "bg-amber-400/10 text-amber-300 ring-amber-400/20",
  danger: "bg-red-400/10 text-red-300 ring-red-400/20",
  info: "bg-sky-400/10 text-sky-300 ring-sky-400/20",
  accent: "bg-accent/10 text-accent ring-accent/20",
};

export function Badge({
  children,
  tone = "neutral",
  dot = false,
  className = "",
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset ${BADGE_TONES[tone]} ${className}`}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

const ORDER_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  paid: { label: "Pago", tone: "success" },
  pending: { label: "Pendente", tone: "warning" },
  expired: { label: "Expirado", tone: "neutral" },
  canceled: { label: "Cancelado", tone: "danger" },
  cancelled: { label: "Cancelado", tone: "danger" },
  refunded: { label: "Estornado", tone: "info" },
  failed: { label: "Falhou", tone: "danger" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = ORDER_STATUS[status] ?? { label: status, tone: "neutral" as const };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon ? (
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-white/[0.03] text-white/40">
          {icon}
        </div>
      ) : null}
      <div className="text-sm font-medium text-white/80">{title}</div>
      {description ? <p className="mt-1 max-w-sm text-[13px] text-white/40">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`rounded-md bg-[linear-gradient(90deg,rgb(255_255_255/0.04)_25%,rgb(255_255_255/0.08)_50%,rgb(255_255_255/0.04)_75%)] bg-[length:200%_100%] [animation:hot-shimmer_1.6s_ease-in-out_infinite] ${className}`}
    />
  );
}

/** Abas segmentadas (filtros curtos). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-white/[0.02] p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`h-7 rounded-md px-3 text-[13px] transition-colors duration-150 ${
              on ? "bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]" : "text-white/50 hover:text-white/80"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

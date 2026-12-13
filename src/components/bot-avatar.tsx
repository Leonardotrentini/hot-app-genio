/** Avatar do bot com a inicial do nome (o Telegram não expõe a foto sem baixar). */
export function BotAvatar({ name, size = 40, cor }: { name: string; size?: number; cor?: string }) {
  const ini = name.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 1).toUpperCase() || "B";
  return (
    <span
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        ...(cor ? { background: `linear-gradient(135deg, ${cor}55, ${cor}18)`, boxShadow: `inset 0 0 0 1px ${cor}40` } : {}),
      }}
      className={`flex shrink-0 items-center justify-center rounded-xl font-semibold text-fg ${
        cor ? "" : "bg-gradient-to-br from-white/[0.12] to-white/[0.03] ring-1 ring-white/10"
      }`}
    >
      {ini}
    </span>
  );
}

/**
 * Horário de silêncio do motor de fluxo (fuso America/Sao_Paulo).
 * Etapas que cairiam dentro do intervalo saem no fim dele (ex.: 08:00), espaçadas em ≥5 min, mantendo a ordem.
 */
export const QUIET_TZ = "America/Sao_Paulo";
export const QUIET_GAP_MS = 5 * 60_000;
export const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type QuietCfg = { quietEnabled: boolean; quietStart: string; quietEnd: string; quietGraceHours?: number };

/** Maior carência aceita: 30 dias. */
export const MAX_CARENCIA_H = 720;

const toMin = (hhmm: string) => {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: QUIET_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Minuto do dia em São Paulo. */
export function localMinuteOfDay(t: number) {
  const [h, m] = fmt.format(new Date(t)).split(":").map(Number);
  return h * 60 + m;
}

/** Se t cai no silêncio, devolve o instante do fim do silêncio (início do minuto); senão null. */
export function quietEndFor(t: number, cfg: QuietCfg | null | undefined): number | null {
  if (!cfg?.quietEnabled) return null;
  const start = toMin(cfg.quietStart);
  const end = toMin(cfg.quietEnd);
  if (start === null || end === null || start === end) return null;
  const cur = localMinuteOfDay(t);
  const inside = start < end ? cur >= start && cur < end : cur >= start || cur < end;
  if (!inside) return null;
  const delta = (end - cur + 1440) % 1440;
  const minuteStart = t - (t % 60_000);
  return minuteStart + delta * 60_000;
}

/**
 * Ajusta horários (em ms) ao silêncio. Retorna { at, quiet } por item, na mesma ordem.
 * Os que caíram no silêncio vão para o fim dele, um a cada 5 min, na ordem original.
 */
export function shiftQuiet(times: number[], cfg: QuietCfg | null | undefined) {
  const out = times.map((t) => ({ at: t, quiet: false }));
  const order = times.map((t, i) => ({ t, i })).sort((a, b) => a.t - b.t || a.i - b.i);
  const perEnd = new Map<number, number>();
  for (const { t, i } of order) {
    const end = quietEndFor(t, cfg);
    if (end === null) continue;
    const k = perEnd.get(end) ?? 0;
    perEnd.set(end, k + 1);
    out[i] = { at: end + k * QUIET_GAP_MS, quiet: true };
  }
  return out;
}

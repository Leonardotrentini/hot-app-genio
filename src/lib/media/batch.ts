/** Distribuição automática das mídias de uma pasta em horários (fuso de Brasília, UTC-3). */
import { prisma } from "@/lib/prisma";
import { botoesParaGravar, type BotaoUrl } from "@/lib/channel-buttons";

const BR_OFFSET_MS = 3 * 60 * 60 * 1000;

export type CalendarItem = { midiaId: string; nome: string; quando: string; legenda: string };

function brDateParts(d: Date) {
  const br = new Date(d.getTime() - BR_OFFSET_MS);
  return { y: br.getUTCFullYear(), m: br.getUTCMonth(), day: br.getUTCDate() };
}

export function formatBr(d: Date) {
  const br = new Date(d.getTime() - BR_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${br.getUTCFullYear()}-${p(br.getUTCMonth() + 1)}-${p(br.getUTCDate())}T${p(br.getUTCHours())}:${p(br.getUTCMinutes())}:00-03:00`;
}

/** Função pura: monta o calendário (testável sem banco). */
export function buildBatchCalendar(input: {
  items: { id: string; nome: string }[];
  inicio: string;
  postsPorDia: number;
  horarios: string[];
  legendas?: string[];
}): CalendarItem[] {
  const inicio = new Date(input.inicio);
  if (Number.isNaN(inicio.getTime())) throw new Error("inicio inválido (use ISO, ex.: 2026-12-12T08:00:00-03:00)");
  const horarios = [...new Set(input.horarios.map((h) => h.trim()))].sort();
  for (const h of horarios) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h)) throw new Error(`Horário inválido: ${h} (use HH:MM)`);
  }
  if (!horarios.length) throw new Error("Informe pelo menos um horário");
  if (input.postsPorDia < 1) throw new Error("postsPorDia precisa ser >= 1");
  if (input.postsPorDia > horarios.length) {
    throw new Error(`postsPorDia (${input.postsPorDia}) maior que o número de horários (${horarios.length})`);
  }
  const slotsDia = horarios.slice(0, input.postsPorDia);
  const legendas = (input.legendas || []).filter((l) => l !== undefined);

  const out: CalendarItem[] = [];
  const { y, m, day } = brDateParts(inicio);
  let d = 0;
  while (out.length < input.items.length) {
    for (const h of slotsDia) {
      if (out.length >= input.items.length) break;
      const [hh, mm] = h.split(":").map(Number);
      // meia-noite BR do dia + d, depois o horário
      const slot = new Date(Date.UTC(y, m, day + d, hh, mm) + BR_OFFSET_MS);
      if (slot < inicio) continue;
      const i = out.length;
      const item = input.items[i];
      out.push({
        midiaId: item.id,
        nome: item.nome,
        quando: formatBr(slot),
        legenda: legendas.length ? legendas[i % legendas.length] : "",
      });
    }
    d += 1;
    if (d > 3660) throw new Error("Calendário longo demais");
  }
  return out;
}

export async function scheduleFolderBatch(input: {
  channelId: string;
  botId: string;
  pasta: string;
  inicio: string;
  postsPorDia: number;
  horarios: string[];
  legendas?: string[];
  /** pula mídias que já foram postadas (ou estão agendadas) neste canal */
  pularUsadas?: boolean;
  /** botões de todos os posts do lote; omitido = usa os botões padrão do canal */
  botoes?: BotaoUrl[] | null;
  dryRun: boolean;
}) {
  const channel = await prisma.channel.findUnique({ where: { id: input.channelId } });
  if (!channel) throw new Error("Canal não encontrado");
  if (channel.botId !== input.botId) throw new Error("Este canal não pertence a este bot");
  if (channel.chatId.startsWith("pending:")) throw new Error("Canal ainda sem Chat ID real (vincule com /vincular)");

  const media = await prisma.media.findMany({
    where: { botId: input.botId, pasta: input.pasta },
    orderBy: { ordem: "asc" },
    select: { id: true, nomeArquivo: true, status: true },
  });
  if (!media.length) throw new Error(`Nenhuma mídia na pasta "${input.pasta}" deste bot`);
  const prontas = media.filter((m) => m.status === "ready");
  const notReady = media.length - prontas.length;
  if (!prontas.length) throw new Error("Nenhuma mídia pronta ainda nessa pasta (veja status_importacao)");
  let jaUsadas = 0;
  let ready = prontas;
  if (input.pularUsadas) {
    const { usoDeMidiasNoCanal } = await import("@/lib/channel-insights");
    const uso = await usoDeMidiasNoCanal(input.channelId, prontas.map((m) => m.id));
    ready = prontas.filter((m) => !uso.get(m.id)?.vezesNoCanal);
    jaUsadas = prontas.length - ready.length;
    if (!ready.length) throw new Error(`Todas as ${prontas.length} mídias prontas dessa pasta já foram usadas neste canal`);
  }

  const calendar = buildBatchCalendar({
    items: ready.map((m) => ({ id: m.id, nome: m.nomeArquivo })),
    inicio: input.inicio,
    postsPorDia: input.postsPorDia,
    horarios: input.horarios,
    legendas: input.legendas,
  });

  const summary = {
    canal: channel.title,
    pasta: input.pasta,
    posts: calendar.length,
    primeiro: calendar[0]?.quando,
    ultimo: calendar[calendar.length - 1]?.quando,
    ignoradasNaoProntas: notReady,
    ...(input.pularUsadas ? { puladasJaUsadas: jaUsadas } : {}),
  };

  if (input.dryRun) return { dryRun: true, ...summary, calendario: calendar };

  // grava em blocos (sem limite de 40)
  for (let i = 0; i < calendar.length; i += 200) {
    await prisma.channelPost.createMany({
      data: calendar.slice(i, i + 200).map((c) => ({
        botId: input.botId,
        channelId: input.channelId,
        message: c.legenda,
        mediaType: "library",
        mediaIdsJson: JSON.stringify([c.midiaId]),
        botoesJson: botoesParaGravar(input.botoes) ?? null,
        status: "scheduled",
        scheduledAt: new Date(c.quando),
      })),
    });
  }
  return { dryRun: false, agendados: calendar.length, ...summary, calendario: calendar.slice(0, 60), mostrando: Math.min(60, calendar.length) };
}

export async function cancelChannelPost(postId: string) {
  const res = await prisma.channelPost.updateMany({
    where: { id: postId, status: { in: ["scheduled", "draft"] } },
    data: { status: "cancelled" },
  });
  if (res.count === 0) {
    const p = await prisma.channelPost.findUnique({ where: { id: postId }, select: { status: true } });
    if (!p) throw new Error("Post não encontrado");
    throw new Error(`Não dá para cancelar: o post está "${p.status}"`);
  }
  return { ok: true, postId, status: "cancelled" };
}

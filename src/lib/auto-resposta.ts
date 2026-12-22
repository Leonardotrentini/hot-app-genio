/**
 * Auto-resposta: o lead escreveu um texto no bot e recebe uma mensagem curta com os botões dos planos
 * (ou, com PIX pendente, como pagar e os botões do PIX dele). Ligada por bot em autoRespostaTexto.
 * Usa um FollowUp próprio ("auto_resposta"): não é etapa, então não pula nem atrasa a cadência. Quem espera é ela.
 */
import { InlineKeyboard, type Api } from "grammy";
import { formatBRL } from "./amplopay";
import { AUTO_RESPOSTA_PIX_PADRAO } from "./auto-resposta-texto";
import { comDesconto } from "./botoes";
import { descontoEmAberto, pixValendo, vagaNaConversa } from "./conversa";
import { logMessage } from "./conversations";
import { erroDeHtml } from "./mensagem-entrega";
import { botoesPix } from "./pix-botao";
import { prisma } from "./prisma";
import { throttleSend } from "./tg-throttle";
import { depoisDaResposta, pegarTrava, soltarTrava } from "./travas";

export const TIPO_AUTO = "auto_resposta";
/** No máximo uma por lead neste intervalo. */
const PAUSA_MS = 30 * 60_000;
/** Resposta que não achou vaga neste tempo não sai mais: a conversa já andou. */
const VALIDADE_MS = 10 * 60_000;
/** Até quanto a própria requisição espera a vaga; mais que isso fica para o cron de 1 minuto. */
const ESPERA_MS = 90_000;
const TRAVA_MS = 15_000;

type Lead = { botId: string; telegramUserId: string };

export const ehTextoLivre = (texto: unknown): texto is string => typeof texto === "string" && Boolean(texto.trim()) && !texto.startsWith("/");

/** Chamado quando o lead escreve. Responde na hora ou, se outra mensagem está perto, na primeira vaga. */
export async function autoResponder(lead: Lead) {
  const trava = `auto:${lead.botId}:${lead.telegramUserId}`;
  if (!(await pegarTrava(trava, TRAVA_MS))) return;
  let job: { id: string; runAt: Date };
  try {
    const recente = await prisma.followUp.count({
      where: {
        ...lead,
        type: TIPO_AUTO,
        OR: [{ status: { in: ["pending", "processing"] } }, { status: "sent", updatedAt: { gt: new Date(Date.now() - PAUSA_MS) } }],
      },
    });
    if (recente) return;
    const vaga = await vagaNaConversa(lead, new Date(Date.now() + VALIDADE_MS));
    if (!vaga) return;
    job = await prisma.followUp.create({ data: { ...lead, type: TIPO_AUTO, runAt: vaga } });
  } finally {
    await soltarTrava(trava);
  }

  const { processFollowUp } = await import("./followups");
  const espera = job.runAt.getTime() - Date.now();
  if (espera <= 0) await processFollowUp(job.id);
  else if (espera <= ESPERA_MS) {
    await depoisDaResposta(async () => {
      await new Promise((r) => setTimeout(r, espera));
      await processFollowUp(job.id);
    });
  }
}

type Job = Lead & { createdAt: Date; bot: { isActive: boolean; autoRespostaTexto: string | null; autoRespostaPixTexto: string | null } };

/** Executa o envio reservado. Date = outra mensagem entrou na frente, tentar nesse horário; false = não sai mais. */
export async function enviarAutoResposta(job: Job, api: Api): Promise<true | false | Date> {
  const { bot, botId, telegramUserId } = job;
  if (!bot.isActive || !bot.autoRespostaTexto?.trim()) return false;
  const vaga = await vagaNaConversa(job, new Date(job.createdAt.getTime() + VALIDADE_MS));
  if (!vaga) return false;
  if (vaga.getTime() > Date.now()) return vaga;

  const { fillVars } = await import("./flow-steps");
  const [lead, pix] = await Promise.all([
    prisma.lead.findFirst({ where: { botId, telegramUserId }, select: { firstName: true } }),
    pixValendo(job),
  ]);
  const nome = lead?.firstName;
  let texto: string;
  let kb: InlineKeyboard;
  if (pix?.pixCopyPaste) {
    texto = fillVars(bot.autoRespostaPixTexto?.trim() || AUTO_RESPOSTA_PIX_PADRAO, {
      nome,
      plano: pix.plan?.name,
      valor: formatBRL(pix.amountCents),
    });
    kb = botoesPix(pix, { copiar: "📋 Copiar PIX", verificar: "🔎 Já paguei" });
  } else {
    texto = fillVars(bot.autoRespostaTexto, { nome });
    // quem já recebeu desconto na recuperação não volta ao preço cheio
    const desconto = await descontoEmAberto(job);
    const planos = await prisma.plan.findMany({ where: { botId, isActive: true }, orderBy: { priceCents: "asc" } });
    kb = new InlineKeyboard();
    for (const p of planos) kb.text(`${p.name} — ${formatBRL(comDesconto(p.priceCents, desconto))}`, `buy:${p.id}:${desconto}`).row();
  }

  const chatId = Number(telegramUserId);
  const semTags = texto.replace(/<\/?(b|i|u|s|tg-spoiler)>/g, "");
  await throttleSend(chatId);
  try {
    await api.sendMessage(chatId, texto, { parse_mode: "HTML", reply_markup: kb });
  } catch (e) {
    if (!erroDeHtml(e)) throw e;
    await api.sendMessage(chatId, semTags, { reply_markup: kb });
  }
  const botoes = kb.inline_keyboard.flat().map((b) => `[${b.text}]`);
  // a mensagem já saiu: falha ao registrar não pode virar falha de envio
  await logMessage({ botId, telegramUserId, direction: "bot", text: [`[auto-resposta] ${semTags}`, ...botoes].join("\n") }).catch((e) =>
    console.error("[auto-resposta] conversa", e instanceof Error ? e.message : e),
  );
  return true;
}

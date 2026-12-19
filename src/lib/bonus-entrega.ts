/** Bônus do plano no servidor: validação ao salvar e entrega depois do pagamento. */
import { z } from "zod";
import { ENTREGAS_BONUS, lerBonus, MAX_BONUS, MAX_MIDIAS_BONUS, problemaDoBonus, type Bonus } from "./bonus";
import { liberarCanal } from "./delivery";
import { enviarEntrega, erroDeHtml, escaparHtml, mensagemComLinks } from "./mensagem-entrega";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";

export const bonusSchema = z
  .array(
    z.object({
      nome: z.string().trim().min(1).max(120),
      entrega: z.enum(ENTREGAS_BONUS),
      mensagem: z.string().max(3000).default(""),
      midiaIds: z.array(z.string().min(1)).max(MAX_MIDIAS_BONUS).default([]),
      canalId: z.string().min(1).nullable().default(null),
      link: z.string().trim().max(1000).nullable().default(null),
    }),
  )
  .max(MAX_BONUS);

/** Guarda só o campo da entrega escolhida (trocar de "link" para "canal" não deixa resto). */
export const limparBonus = (lista: Bonus[]): Bonus[] =>
  lista.map((b) => ({
    ...b,
    midiaIds: b.entrega === "privado" ? [...new Set(b.midiaIds)] : [],
    canalId: b.entrega === "canal" ? b.canalId : null,
    link: b.entrega === "link" ? b.link : null,
  }));

/** Confere se os bônus podem ser entregues pelo bot do plano. Lança erro com o motivo. */
export async function validarBonus(lista: Bonus[], plano: { botId?: string | null; channelId?: string | null }) {
  for (const b of lista) {
    const problema = problemaDoBonus(b);
    if (problema) throw new Error(problema);
    if (!b.midiaIds.length && !b.canalId) continue;
    if (!plano.botId) throw new Error(`Bônus “${b.nome}”: escolha o bot do plano para usar mídia ou canal.`);
    if (b.midiaIds.length) {
      const { resolveLibraryMedia } = await import("./media/library");
      await resolveLibraryMedia(plano.botId, b.midiaIds);
    }
    if (b.canalId) {
      if (b.canalId === plano.channelId) throw new Error(`Bônus “${b.nome}”: esse canal já é o do plano.`);
      const { assertNotVaultChannels } = await import("./vault");
      await assertNotVaultChannels([b.canalId]);
      const canal = await prisma.channel.findUnique({ where: { id: b.canalId }, select: { botId: true } });
      if (canal?.botId !== plano.botId) throw new Error(`Bônus “${b.nome}”: o canal não pertence ao bot do plano.`);
    }
  }
}

/**
 * Entrega os bônus de um pedido pago, cada um na sua mensagem. Um bônus com falha não impede os outros.
 * Devolve os que ficaram para entregar à mão (escolha do plano ou falha no envio).
 */
export async function entregarBonus(order: {
  botId: string;
  telegramUserId: string;
  telegramUsername?: string | null;
  bot: { tokenEnc: string };
  plan: { id: string; durationDays: number; bonusJson?: string | null };
}) {
  const lista = lerBonus(order.plan.bonusJson);
  const manuais: string[] = [];
  const falhas: string[] = [];
  if (!lista.length) return { manuais, falhas };

  const { api } = createTelegramClient(order.bot.tokenEnc);
  const chatId = Number(order.telegramUserId);

  for (const b of lista) {
    const titulo = `🎁 <b>Bônus: ${escaparHtml(b.nome)}</b>`;
    const texto = (padrao = "") => [titulo, b.mensagem.trim() || padrao].filter(Boolean).join("\n\n");
    try {
      if (b.entrega === "manual") {
        manuais.push(b.nome);
        await enviarEntrega(api, chatId, texto("Seu bônus vai ser enviado aqui no privado em breve."));
      } else if (b.entrega === "link") {
        await enviarEntrega(api, chatId, mensagemComLinks(texto(), "", [{ titulo: "Acesse aqui", url: b.link! }]));
      } else if (b.entrega === "canal") {
        const canal = await prisma.channel.findUnique({ where: { id: b.canalId! } });
        if (!canal || canal.botId !== order.botId || canal.chatId.startsWith("pending:")) throw new Error("canal indisponível");
        const { url } = await liberarCanal({
          bot: { id: order.botId, tokenEnc: order.bot.tokenEnc },
          canal,
          planId: order.plan.id,
          durationDays: order.plan.durationDays,
          telegramUserId: order.telegramUserId,
          telegramUsername: order.telegramUsername,
          bonus: true,
        });
        await enviarEntrega(api, chatId, mensagemComLinks(texto(), "", [{ titulo: canal.title, url }]));
      } else if (b.midiaIds.length) {
        const { resolveLibraryMedia } = await import("./media/library");
        const { sendLibraryMedia } = await import("./media/send");
        const itens = await resolveLibraryMedia(order.botId, b.midiaIds);
        // o Telegram não mistura documento com foto/vídeo no mesmo álbum
        const grupos = [itens.filter((m) => m.tipo !== "document"), itens.filter((m) => m.tipo === "document")].filter((g) => g.length);
        // texto com formatação inválida: vai separado, para a mídia sair de qualquer jeito
        let textoSeparado = false;
        for (const [i, grupo] of grupos.entries()) {
          try {
            await sendLibraryMedia(api, chatId, grupo, i === 0 ? { text: texto() } : {});
          } catch (e) {
            if (i > 0 || !erroDeHtml(e)) throw e;
            await sendLibraryMedia(api, chatId, grupo);
            textoSeparado = true;
          }
        }
        if (textoSeparado) await enviarEntrega(api, chatId, texto());
      } else {
        await enviarEntrega(api, chatId, texto());
      }
    } catch (e) {
      console.error("[bonus] entrega falhou", order.plan.id, b.entrega, e instanceof Error ? e.message : "erro");
      falhas.push(b.nome);
    }
  }
  return { manuais, falhas };
}

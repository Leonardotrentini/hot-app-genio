import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handleBotUpdate } from "@/lib/funnel";
import { erroSemReenvio, isBlockedError } from "@/lib/tg-throttle";
import { pegarTrava, soltarTrava } from "@/lib/travas";

/** Folga para o after() que manda as etapas com atraso em segundos e apaga mídias. */
export const maxDuration = 150;

/** Por quanto tempo um update já recebido é ignorado se o Telegram mandar de novo. */
const UPDATE_REPETIDO_MS = 24 * 3600_000;

type UpdatePrivado = {
  update_id?: number;
  message?: { chat?: { id?: number; type?: string } };
  callback_query?: { from?: { id?: number }; message?: { chat?: { type?: string } } };
};

/** Pessoa da conversa privada que gerou o update (403 em grupo ou canal não é bloqueio da pessoa). */
function pessoaDoUpdate(u: UpdatePrivado) {
  if (u.message?.chat?.type === "private") return u.message.chat.id ?? null;
  if (u.callback_query?.message?.chat?.type === "private") return u.callback_query.from?.id ?? null;
  return null;
}

type Ctx = { params: Promise<{ botId: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { botId } = await ctx.params;
  const secret = req.headers.get("x-telegram-bot-api-secret-token") || "";
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot || !bot.isActive) {
    return NextResponse.json({ error: "bot" }, { status: 404 });
  }
  if (!secret || secret !== bot.webhookSecret) {
    return NextResponse.json({ error: "secret" }, { status: 401 });
  }

  const update = await req.json().catch(() => null);
  if (!update || typeof update !== "object") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const updateId = (update as UpdatePrivado).update_id;
  const trava = typeof updateId === "number" ? `upd:${botId}:${updateId}` : null;
  if (trava && !(await pegarTrava(trava, UPDATE_REPETIDO_MS))) {
    return NextResponse.json({ ok: true, repetido: true });
  }

  try {
    await handleBotUpdate(botId, update);
    return NextResponse.json({ ok: true });
  } catch (e) {
    // 500 faz o Telegram reenviar o mesmo update: só para erro passageiro (rede, 5xx, 429)
    if (isBlockedError(e)) {
      const pessoa = pessoaDoUpdate(update as UpdatePrivado);
      if (pessoa) {
        const { markBlocked } = await import("@/lib/flow-steps");
        await markBlocked(botId, String(pessoa)).catch((err) => console.error("[bloqueio]", err));
      }
      return NextResponse.json({ ok: true, blocked: true });
    }
    if (erroSemReenvio(e)) {
      console.warn("webhook telegram, sem reenvio:", (e as { description?: string }).description);
      return NextResponse.json({ ok: true, ignorado: true });
    }
    console.error("webhook telegram", e);
    if (trava) await soltarTrava(trava);
    return NextResponse.json({ error: "processing" }, { status: 500 });
  }
}

import { describe, expect, it } from "vitest";
import { retargetBotLinks } from "@/lib/tg-html";

describe("trocar o bot do link camuflado", () => {
  it("troca links e menções de bot, mantendo texto e ?start", () => {
    const msg =
      'Vem 🔥\n\n<a href="https://t.me/thayna_previas_bot?start=previas">Minha Rosinha 🔥</a>\nou fala com @thayna_previas_bot';
    const r = retargetBotLinks(msg, "@thayna_acesso_vip_bot");
    expect(r.trocados).toBe(2);
    expect(r.message).toBe(
      'Vem 🔥\n\n<a href="https://t.me/thayna_acesso_vip_bot?start=previas">Minha Rosinha 🔥</a>\nou fala com @thayna_acesso_vip_bot',
    );
  });

  it("não mexe em canal, convite, e-mail nem no que já leva ao bot certo", () => {
    const msg =
      '<a href="https://t.me/+AbCdEf">Grupo</a> <a href="https://t.me/thayna_canal">Canal</a> x@mail.com ' +
      '<a href="https://t.me/thayna_acesso_vip_bot">VIP</a>';
    expect(retargetBotLinks(msg, "thayna_acesso_vip_bot")).toEqual({ message: msg, trocados: 0 });
  });

  it("sem bot escolhido não muda nada", () => {
    expect(retargetBotLinks("https://t.me/a_bot", "")).toEqual({ message: "https://t.me/a_bot", trocados: 0 });
  });
});

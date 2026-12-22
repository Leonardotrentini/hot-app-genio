import { describe, expect, it } from "vitest";
import { montarPrevia, tamanhoVisivel, type MidiaPrevia } from "@/lib/previa-post";

const foto = (id: string): MidiaPrevia => ({ id, tipo: "photo", nome: id });
const botoes = [{ texto: "VIP", url: "https://t.me/x_bot" }];

describe("prévia do post como no Telegram", () => {
  it("mídia única: texto na legenda e botões na mesma mensagem", () => {
    const { bolhas } = montarPrevia({ texto: "oi", midias: [foto("1")], botoes });
    expect(bolhas).toEqual([{ midias: [foto("1")], texto: "oi", botoes }]);
  });

  it("álbum: os botões vão na mensagem seguinte, com o texto do canal", () => {
    const { bolhas } = montarPrevia({ texto: "oi", midias: [foto("1"), foto("2")], botoes, textoBotoesAlbum: "vem" });
    expect(bolhas.map((b) => [b.midias.length, b.texto, b.botoes.length])).toEqual([[2, "oi", 0], [0, "vem", 1]]);
    expect(montarPrevia({ texto: "oi", midias: [foto("1"), foto("2")], botoes: [] }).bolhas).toHaveLength(1);
  });

  it("texto acima de 1024: vai separado na Biblioteca e avisa na mídia por link", () => {
    const texto = "a".repeat(1100);
    const { bolhas } = montarPrevia({ texto, midias: [foto("1")], botoes });
    expect(bolhas.map((b) => [b.midias.length, b.texto.length, b.botoes.length])).toEqual([[1, 0, 0], [0, 1100, 1]]);
    const link = montarPrevia({ texto, midias: [{ url: "https://a/b.jpg", tipo: "photo", nome: "b" }], botoes });
    expect(link.bolhas).toHaveLength(1);
    expect(link.aviso).toMatch(/1024/);
  });

  it("@bot vira link, tags não contam no tamanho e vazio não gera mensagem", () => {
    expect(montarPrevia({ texto: "chama @x_bot", midias: [], botoes: [], botUsername: "x_bot" }).bolhas[0].texto).toContain('href="https://t.me/x_bot?start=previa"');
    expect(tamanhoVisivel("<b>a</b>&amp;")).toBe(2);
    expect(montarPrevia({ texto: " ", midias: [], botoes }).bolhas).toEqual([]);
  });
});

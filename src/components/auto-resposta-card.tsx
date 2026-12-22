"use client";

/** Resposta automática quando o lead escreve no bot. Salvar vale na hora. */
import { useState } from "react";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { Badge, Button, Card, CardHeader, Label } from "@/components/ui";
import { AUTO_RESPOSTA_PIX_PADRAO, MAX_AUTO_RESPOSTA } from "@/lib/auto-resposta-texto";

export type AutoRespostaConfig = { autoRespostaTexto: string | null; autoRespostaPixTexto: string | null };

export function AutoRespostaCard({ bot, salvar }: { bot: AutoRespostaConfig; salvar: (body: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const salvo = { texto: bot.autoRespostaTexto ?? "", pix: bot.autoRespostaPixTexto || AUTO_RESPOSTA_PIX_PADRAO };
  const [texto, setTexto] = useState(salvo.texto);
  const [pix, setPix] = useState(salvo.pix);
  const [salvando, setSalvando] = useState(false);
  const sujo = texto.trim() !== salvo.texto.trim() || pix.trim() !== salvo.pix.trim();
  const longo = texto.length > MAX_AUTO_RESPOSTA || pix.length > MAX_AUTO_RESPOSTA;

  async function enviar() {
    setSalvando(true);
    try {
      const pixProprio = pix.trim() && pix.trim() !== AUTO_RESPOSTA_PIX_PADRAO ? pix.trim() : null;
      const ok = await salvar({ autoRespostaTexto: texto.trim() || null, autoRespostaPixTexto: pixProprio }, texto.trim() ? "Auto-resposta salva e valendo" : "Auto-resposta desligada");
      if (ok && !pixProprio) setPix(AUTO_RESPOSTA_PIX_PADRAO);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Auto-resposta"
        description="Quando a pessoa escreve um texto no bot. No máximo uma a cada 30 minutos, sem mexer na sequência do fluxo."
        actions={
          <Badge tone={salvo.texto ? "success" : "neutral"} dot>
            {salvo.texto ? "Ligada" : "Desligada"}
          </Badge>
        }
      />
      <fieldset disabled={salvando} className="min-w-0 space-y-5">
        <div>
          <Label>Mensagem</Label>
          <EmojiTextArea formatar rows={3} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Oi {nome}, escolhe aqui embaixo como você quer me ver 👇" />
          <p className="mt-1.5 text-2xs text-fg-4">Vai com os botões dos planos ativos. Aceita {"{nome}"}. Deixe vazio para desligar.</p>
        </div>
        <div>
          <Label>Para quem tem PIX pendente</Label>
          <EmojiTextArea formatar rows={6} value={pix} onChange={(e) => setPix(e.target.value)} />
          <p className="mt-1.5 text-2xs text-fg-4">
            Vai com os botões Copiar PIX e Já paguei do PIX da pessoa. Aceita {"{nome}"}, {"{plano}"} e {"{valor}"}. Só vale com a mensagem de cima preenchida.
          </p>
        </div>
      </fieldset>
      <div className="mt-4 flex items-center justify-end gap-3">
        <span className="text-2xs text-fg-4">
          {longo ? (
            <span className="text-red-300">No máximo {MAX_AUTO_RESPOSTA} caracteres</span>
          ) : sujo ? (
            <span className="text-amber-300">● alterações não salvas</span>
          ) : (
            "Ao salvar, vale na hora"
          )}
        </span>
        <Button size="sm" onClick={() => void enviar()} loading={salvando} disabled={!sujo || longo}>
          Salvar auto-resposta
        </Button>
      </div>
    </Card>
  );
}

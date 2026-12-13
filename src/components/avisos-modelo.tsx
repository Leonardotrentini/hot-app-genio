"use client";

/** Avisos e relatório no Telegram de uma modelo: vincular o chat, ligar/desligar e escolher a frequência. */
import { useEffect, useState } from "react";
import { Button, Card, Label, Select } from "@/components/ui";

type Situacao = {
  vinculado: boolean;
  viaBot: string | null;
  config: { alertas: boolean; relatorio: "off" | "diario" | "semanal"; hora: number; diaSemana: number };
  ultimoRelatorio: string | null;
  codigoPendente: { codigo: string; expira: string } | null;
};
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function AvisosModelo({ modeloId }: { modeloId: string }) {
  const [s, setS] = useState<Situacao | null>(null);
  const [codigo, setCodigo] = useState<{ codigo: string; instrucao: string; bots: string[] } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [versao, setVersao] = useState(0);
  const url = `/api/modelos/${modeloId}/avisos`;

  useEffect(() => {
    let vivo = true;
    fetch(url)
      .then((r) => r.json())
      .then((d) => vivo && !d.error && setS(d))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [url, versao]);

  // enquanto há um código esperando, confere a cada 5 s se o chat foi vinculado
  const esperando = Boolean(codigo) && !s?.vinculado;
  useEffect(() => {
    if (!esperando) return;
    const t = setInterval(() => setVersao((v) => v + 1), 5000);
    return () => clearInterval(t);
  }, [esperando]);

  async function call(method: string, body: unknown) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Falha");
      return d;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  }
  const salvar = async (patch: Partial<Situacao["config"]> & { desvincular?: boolean }) => {
    const d = await call("PATCH", patch);
    if (d) setS(d);
  };

  if (!s) return null;
  const c = s.config;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-medium text-white">Avisos e relatório no Telegram</h3>
          <p className="mt-1 text-xs text-white/50">
            Alertas (cofre quebrado, canal sem post agendado, post com falha, queda no pagamento do PIX, muitos bloqueios, bot sem /start)
            e um resumo com receita, melhor etapa e melhor post.
          </p>
        </div>
        {s.vinculado ? (
          <span className="rounded-full bg-[#9dff14]/15 px-2 py-0.5 text-xs text-[#9dff14]">Vinculado via {s.viaBot}</span>
        ) : (
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/60">Não vinculado</span>
        )}
      </div>

      {!s.vinculado ? (
        <div className="mt-4 space-y-2">
          {codigo ? (
            <div className="rounded-lg border border-[#9dff14]/30 bg-[#9dff14]/5 p-3 text-sm text-white">
              Abra {codigo.bots.length ? codigo.bots.join(" ou ") : "um bot da modelo"} no Telegram e mande:
              <div className="my-2 font-mono text-lg text-[#9dff14]">/avisos {codigo.codigo}</div>
              <span className="text-xs text-white/50">O código vale 30 minutos. Esta tela atualiza sozinha quando o chat for vinculado.</span>
            </div>
          ) : null}
          <Button
            disabled={busy}
            onClick={async () => {
              const d = await call("POST", { acao: "codigo" });
              if (d) setCodigo(d);
            }}
          >
            {codigo ? "Gerar outro código" : "Vincular meu Telegram"}
          </Button>
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <div>
          <Label>Alertas</Label>
          <Select value={c.alertas ? "1" : "0"} onChange={(e) => void salvar({ alertas: e.target.value === "1" })} aria-label="Alertas">
            <option value="1">Ligados</option>
            <option value="0">Desligados</option>
          </Select>
        </div>
        <div>
          <Label>Relatório</Label>
          <Select value={c.relatorio} onChange={(e) => void salvar({ relatorio: e.target.value as Situacao["config"]["relatorio"] })} aria-label="Relatório">
            <option value="semanal">Semanal</option>
            <option value="diario">Diário</option>
            <option value="off">Desligado</option>
          </Select>
        </div>
        {c.relatorio === "semanal" ? (
          <div>
            <Label>Dia</Label>
            <Select value={c.diaSemana} onChange={(e) => void salvar({ diaSemana: Number(e.target.value) })} aria-label="Dia do relatório">
              {DIAS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        {c.relatorio !== "off" ? (
          <div>
            <Label>Hora (Brasília)</Label>
            <Select value={c.hora} onChange={(e) => void salvar({ hora: Number(e.target.value) })} aria-label="Hora do relatório">
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      {s.vinculado ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={busy} onClick={async () => (await call("POST", { acao: "teste" })) && setMsg({ ok: true, text: "Mensagem de teste enviada." })}>
            Enviar teste
          </Button>
          <Button variant="secondary" disabled={busy} onClick={async () => (await call("POST", { acao: "relatorio" })) && setMsg({ ok: true, text: "Relatório enviado." })}>
            Mandar relatório agora
          </Button>
          <button
            type="button"
            className="text-xs text-white/40 hover:text-red-300"
            disabled={busy}
            onClick={() => window.confirm("Parar de mandar avisos para este chat?") && void salvar({ desvincular: true })}
          >
            desvincular
          </button>
          {s.ultimoRelatorio ? <span className="text-xs text-white/40">Último relatório: {quando(s.ultimoRelatorio)}</span> : null}
        </div>
      ) : null}
      {msg ? <p className={`mt-3 text-sm ${msg.ok ? "text-[#9dff14]" : "text-red-300"}`}>{msg.text}</p> : null}
    </Card>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import { confirmar } from "@/components/feedback";

export type VaultStatus = "ok" | "quebrado" | "nao_verificado" | "nao_definido";

type Cofre = {
  definido: boolean;
  status: VaultStatus;
  titulo?: string | null;
  chatId?: string;
  erro?: string | null;
  ultimaVerificacao?: string | null;
  midiasGuardadas?: number;
};

type Chat = {
  chatId: string;
  titulo: string;
  tipo: string;
  status: string;
  permissoes: { postar: boolean; apagar: boolean; convidar: boolean };
  usoVenda: { planos: string[]; membrosAtivos: number } | null;
  usoCofre: string[] | null;
  podeSerCofre: boolean;
};

export const VAULT_LABEL: Record<VaultStatus, string> = {
  ok: "Cofre ok",
  quebrado: "Cofre quebrado",
  nao_verificado: "Cofre não verificado",
  nao_definido: "Sem cofre",
};

export function vaultBadgeClass(status: VaultStatus) {
  if (status === "ok") return "bg-accent/15 text-accent";
  if (status === "nao_verificado") return "bg-yellow-400/15 text-yellow-300";
  return "bg-red-500/20 text-red-300";
}

export function VaultSection({
  botId,
  username,
  onChanged,
  onClose,
}: {
  botId: string;
  username: string | null;
  onChanged?: () => void;
  onClose?: () => void;
}) {
  const [cofre, setCofre] = useState<Cofre | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/bots/${botId}/vault`);
    if (!res.ok) return;
    const d = await res.json();
    setCofre(d.cofre);
    setChats(d.chats);
  }, [botId]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/bots/${botId}/vault`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        setCofre(d.cofre);
        setChats(d.chats);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [botId]);

  async function choose(chat: Chat) {
    if (!(await confirmar({ titulo: `Usar "${chat.titulo}" como cofre?`, descricao: "O bot vai postar e apagar uma mensagem de teste lá.", acao: "Usar como cofre" }))) return;
    setBusy(chat.chatId);
    setMsg(null);
    const res = await fetch(`/api/bots/${botId}/vault`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: chat.chatId }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      setMsg({ ok: false, text: d.error || "Não deu para usar esse chat" });
      return;
    }
    setMsg({ ok: true, text: `Cofre definido: ${d.cofre?.titulo}` });
    setPicking(false);
    await load();
    onChanged?.();
  }

  async function verify() {
    setBusy("verify");
    setMsg(null);
    const res = await fetch(`/api/bots/${botId}/vault`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    const item = d.cofres?.[0];
    setMsg(item ? { ok: item.status === "ok", text: item.status === "ok" ? "Cofre ok ✅" : item.erro } : { ok: false, text: "Sem cofre para verificar" });
    await load();
    onChanged?.();
  }

  async function refreshChats() {
    setBusy("refresh");
    await fetch("/api/vaults/backfill", { method: "POST" }).catch(() => undefined);
    setBusy(null);
    await load();
  }

  const status: VaultStatus = cofre?.status ?? "nao_definido";
  const bot = username ? `@${username}` : "o bot";

  return (
    <Card className="mt-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium tracking-[-0.01em] text-white">Canal-cofre</h2>
          <p className="text-sm text-fg-3">Canal privado onde {bot} guarda as mídias importadas.</p>
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} className="text-sm text-fg-3 hover:text-white">
            Fechar
          </button>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className={`rounded-full px-2 py-0.5 text-xs ${vaultBadgeClass(status)}`}>{VAULT_LABEL[status]}</span>
        {cofre?.definido ? (
          <span className="text-sm text-white">
            {cofre.titulo || "Sem título"}{" "}
            <span className="text-fg-3">· {cofre.midiasGuardadas ?? 0} mídias</span>
          </span>
        ) : null}
        {cofre?.ultimaVerificacao ? (
          <span className="text-xs text-fg-3">
            verificado em {new Date(cofre.ultimaVerificacao).toLocaleString("pt-BR")}
          </span>
        ) : null}
      </div>
      {status === "quebrado" && cofre?.erro ? <p className="mt-2 text-sm text-red-300">{cofre.erro}</p> : null}
      {status === "quebrado" || status === "nao_definido" ? (
        <p className="mt-2 text-xs text-red-300/80">A importação de mídia fica bloqueada até resolver.</p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setPicking((v) => !v)}>
          {cofre?.definido ? "Trocar" : "Escolher cofre"}
        </Button>
        {cofre?.definido ? (
          <Button variant="secondary" onClick={() => void verify()} disabled={busy === "verify"}>
            {busy === "verify" ? "Verificando..." : "Verificar agora"}
          </Button>
        ) : null}
      </div>

      {msg ? <p className={`mt-3 text-sm ${msg.ok ? "text-accent" : "text-red-300"}`}>{msg.text}</p> : null}

      {picking || !cofre?.definido ? (
        <div className="mt-5 space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-fg-2">
            <li>Crie um canal privado no Telegram.</li>
            <li>
              Adicione <span className="text-white">{bot}</span> como administrador (com “Publicar” e “Apagar mensagens”).
            </li>
            <li>Ele aparece aqui automaticamente.</li>
          </ol>

          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wide text-fg-3">Chats onde {bot} é admin</span>
            <button
              type="button"
              className="text-xs text-fg-3 hover:text-accent hover:underline"
              onClick={() => void refreshChats()}
              disabled={busy === "refresh"}
            >
              {busy === "refresh" ? "Atualizando..." : "↻ Atualizar lista"}
            </button>
          </div>

          {chats.length === 0 ? (
            <p className="text-sm text-fg-3">Nenhum chat detectado ainda. Faça os passos acima e clique em atualizar.</p>
          ) : (
            <div className="space-y-2">
              {chats.map((c) => {
                const atual = cofre?.chatId === c.chatId;
                const motivo = c.usoVenda
                  ? "Canal de venda (tem clientes)"
                  : !c.permissoes.postar
                    ? "Sem permissão de postar"
                    : !c.permissoes.apagar
                      ? "Sem permissão de apagar"
                      : null;
                return (
                  <div
                    key={c.chatId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2"
                  >
                    <div>
                      <div className="text-sm text-white">{c.titulo}</div>
                      <div className="text-xs text-fg-3">
                        {c.tipo === "channel" ? "Canal" : "Grupo"}
                        {c.usoCofre ? ` · cofre de ${c.usoCofre.join(", ")}` : ""}
                        {motivo ? ` · ${motivo}` : ""}
                      </div>
                    </div>
                    {atual ? (
                      <span className="text-xs text-accent">Cofre atual</span>
                    ) : (
                      <Button
                        variant="secondary"
                        disabled={!c.podeSerCofre || busy === c.chatId}
                        onClick={() => void choose(c)}
                      >
                        {busy === c.chatId ? "Testando..." : "Usar como cofre"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
}

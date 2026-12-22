"use client";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { Button, Card, Input, PageHeader, Select, TextArea } from "@/components/ui";

type Conv = {
  id: string;
  telegramUserId: string;
  telegramUsername: string | null;
  lastMessage: string | null;
  lastMessageAt: string;
  unreadCount: number;
  bot: { name: string };
};

type Detail = Conv & {
  bot: { id: string; name: string };
  messages: { id: string; direction: string; text: string | null; createdAt: string }[];
};

type Bot = { id: string; name: string; username: string | null };

type Plan = { id: string; name: string; botId: string | null };

export default function ConversationsPage() {
  const [list, setList] = useState<Conv[]>([]);
  const [filter, setFilter] = useState("");
  const [bots, setBots] = useState<Bot[]>([]);
  const [botId, setBotId] = useState("");
  const [status, setStatus] = useState<"carregando" | "ok" | "erro">("carregando");
  const pedido = useRef(0);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [text, setText] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState("");

  async function load() {
    // só vale a resposta do último filtro: uma mais lenta não pode cobrir a lista atual
    const n = ++pedido.current;
    const qs = new URLSearchParams();
    if (filter) qs.set("filter", filter);
    if (botId) qs.set("botId", botId);
    try {
      const r = await fetch(`/api/conversations?${qs}`);
      if (!r.ok) throw new Error();
      const dados: Conv[] = await r.json();
      if (n !== pedido.current) return;
      setList(dados);
      setStatus("ok");
    } catch {
      if (n === pedido.current) setStatus("erro");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, botId]);

  useEffect(() => {
    fetch("/api/plans").then((r) => r.json()).then(setPlans);
    fetch("/api/bots").then((r) => (r.ok ? r.json() : [])).then(setBots).catch(() => undefined);
  }, []);

  function trocarFiltro(v: string) {
    if (v === filter) return;
    setList([]);
    setStatus("carregando");
    setFilter(v);
  }

  function trocarBot(v: string) {
    setList([]);
    setStatus("carregando");
    setBotId(v);
    // a conversa aberta é de outro bot: fecha, para não responder pelo bot errado
    if (v && selected && selected.bot.id !== v) {
      setSelected(null);
      setText("");
    }
  }

  async function open(id: string) {
    const d = await fetch(`/api/conversations/${id}`).then((r) => r.json());
    setSelected(d);
    setPlanId(plans.find((p) => p.botId === d.bot.id)?.id || plans[0]?.id || "");
    load();
  }

  // link de outra tela (/conversations?id=…) já abre a conversa
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) return;
    fetch(`/api/conversations/${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Detail | null) => d && setSelected(d))
      .catch(() => undefined);
  }, []);

  async function send() {
    if (!selected || !text.trim()) return;
    await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "send", conversationId: selected.id, text }),
    });
    setText("");
    open(selected.id);
  }

  const planoEscolhido = planId || plans.find((p) => p.botId === selected?.bot.id)?.id || plans[0]?.id || "";

  async function genPix() {
    if (!selected || !planoEscolhido) return;
    await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "generate_pix",
        botId: selected.bot.id,
        planId: planoEscolhido,
        telegramUserId: selected.telegramUserId,
        username: selected.telegramUsername,
      }),
    });
    open(selected.id);
  }

  return (
    <div>
      <PageHeader title="Conversas" subtitle="Inbox dos leads e ações manuais" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          aria-label="Filtrar por bot"
          value={botId}
          onChange={(e) => trocarBot(e.target.value)}
          className="w-full sm:w-72"
        >
          <option value="">Todos os bots</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.username ? `${b.name} (@${b.username})` : b.name}
            </option>
          ))}
        </Select>
        {[
          ["", "Todos"],
          ["pix_pending", "PIX pendente"],
          ["pix_expired", "PIX expirado"],
          ["paid", "Pago"],
        ].map(([v, l]) => (
          <Button key={l} variant={filter === v ? "primary" : "secondary"} onClick={() => trocarFiltro(v)}>
            {l}
          </Button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="max-h-[70vh] space-y-2 overflow-y-auto">
          {status === "carregando" && <p className="text-sm text-fg-3">Carregando…</p>}
          {status === "erro" && (
            <p className="text-sm text-fg-3">
              Não deu para carregar as conversas.{" "}
              <button onClick={load} className="text-accent hover:underline">Tentar de novo</button>
            </p>
          )}
          {status === "ok" && !list.length && (
            <p className="text-sm text-fg-3">Nenhuma conversa com esse filtro.</p>
          )}
          {list.map((c) => (
            <button key={c.id} onClick={() => open(c.id)} className="w-full text-left">
              <Card className={selected?.id === c.id ? "border-accent/40" : ""}>
                <div className="font-medium text-white">
                  {c.telegramUsername ? `@${c.telegramUsername}` : c.telegramUserId}
                  {c.unreadCount ? ` (${c.unreadCount})` : ""}
                </div>
                <div className="truncate text-xs text-fg-3">{c.lastMessage}</div>
                <div className="mt-1 text-2xs text-fg-4">
                  {c.bot.name} · {format(new Date(c.lastMessageAt), "dd/MM HH:mm")}
                </div>
              </Card>
            </button>
          ))}
        </div>

        <Card className="min-h-[70vh]">
          {!selected ? (
            <p className="text-sm text-fg-3">Selecione uma conversa</p>
          ) : (
            <div className="flex h-full flex-col">
              <div className="mb-3 border-b border-line pb-3">
                <div className="font-medium text-white">
                  {selected.telegramUsername || selected.telegramUserId}
                </div>
                <div className="text-xs text-fg-3">
                  {selected.bot.name} · ID {selected.telegramUserId}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Select value={planoEscolhido} onChange={(e) => setPlanId(e.target.value)} className="max-w-xs">
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </Select>
                  <Button variant="secondary" onClick={genPix}>Gerar PIX</Button>
                </div>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto">
                {selected.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${
                      m.direction === "in" ? "bg-white/10 text-white" : "ml-auto bg-accent/15 text-accent-soft"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{m.text}</div>
                    <div className="mt-1 text-2xs opacity-50">{format(new Date(m.createdAt), "HH:mm")}</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva uma mensagem..." />
                <Button onClick={send}>Enviar</Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

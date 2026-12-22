"use client";

import { useEffect, useState } from "react";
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

type Plan = { id: string; name: string; botId: string | null };

export default function ConversationsPage() {
  const [list, setList] = useState<Conv[]>([]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Detail | null>(null);
  const [text, setText] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState("");

  async function load() {
    const qs = filter ? `?filter=${filter}` : "";
    setList(await fetch(`/api/conversations${qs}`).then((r) => r.json()));
  }

  useEffect(() => {
    load();
    fetch("/api/plans").then((r) => r.json()).then(setPlans);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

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
      <div className="mb-4 flex gap-2">
        {[
          ["", "Todos"],
          ["pix_pending", "PIX pendente"],
          ["pix_expired", "PIX expirado"],
          ["paid", "Pago"],
        ].map(([v, l]) => (
          <Button key={l} variant={filter === v ? "primary" : "secondary"} onClick={() => setFilter(v)}>
            {l}
          </Button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="max-h-[70vh] space-y-2 overflow-y-auto">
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

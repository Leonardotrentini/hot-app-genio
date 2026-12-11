"use client";

import { EmojiTextArea } from "@/components/emoji-textarea";
import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader } from "@/components/ui";
import { BotSetupGuide } from "@/components/setup-guide";
import { BotFlowEditor } from "@/components/bot-flow-editor";
import { PixRecoveryEditor } from "@/components/pix-recovery-editor";
import { PhotoButton } from "@/components/photo-button";
import { VaultSection, VAULT_LABEL, vaultBadgeClass, type VaultStatus } from "@/components/vault-section";
import type { BotFlow } from "@/lib/bot-flow";

type Bot = {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  startMessage: string;
  channels: number;
  memberships: number;
  automations?: number;
};

type BotDetail = {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  startMessage: string;
  ctaEnabled: boolean;
  ctaText: string;
  mode: string;
  flow: BotFlow;
  plans: Array<{
    id: string;
    name: string;
    priceCents: number;
    durationDays: number;
    channelTitle: string | null;
  }>;
};

export default function BotsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [startMessage, setStartMessage] = useState(
    "Olá! Bem-vindo. Use o botão abaixo para obter acesso.",
  );
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<BotDetail | null>(null);
  const [editorTab, setEditorTab] = useState<"start" | "recovery">("start");
  const [vaults, setVaults] = useState<Record<string, { status: VaultStatus; erro?: string | null }>>({});
  const [vaultBot, setVaultBot] = useState<Bot | null>(null);

  async function load() {
    const res = await fetch("/api/bots");
    setBots(await res.json());
    void loadVaults();
  }

  async function loadVaults() {
    const res = await fetch("/api/vaults");
    if (!res.ok) return;
    const list = (await res.json()) as Array<{ botId: string; status: VaultStatus; erro?: string | null }>;
    setVaults(Object.fromEntries(list.map((v) => [v.botId, v])));
  }

  useEffect(() => {
    load();
  }, []);

  async function openEdit(botId: string, tab: "start" | "recovery" = "start") {
    setMsg("");
    const res = await fetch(`/api/bots/${botId}`);
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro ao carregar bot");
      return;
    }
    setEditing(data);
    setEditorTab(tab);
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("");
    const res = await fetch("/api/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, token, startMessage }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setMsg(data.error || "Erro ao criar bot");
      return;
    }
    setMsg(data.note || "Bot criado");
    setName("");
    setToken("");
    load();
  }

  async function toggle(bot: Bot) {
    await fetch(`/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !bot.isActive }),
    });
    load();
  }

  /** Troca o nome que aparece no Telegram (e o nome no painel junto). */
  async function rename(bot: Bot) {
    const next = window.prompt(
      `Novo nome de @${bot.username || bot.name} no Telegram (aparece no topo da conversa):`,
      bot.name,
    );
    if (next === null || !next.trim() || next.trim() === bot.name) return;
    const res = await fetch(`/api/bots/${bot.id}/name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setMsg(
      res.ok
        ? `@${bot.username}: nome trocado para “${data.name}” no Telegram ✅`
        : data.error || "Falha ao trocar o nome",
    );
    load();
  }

  /** Copia para o painel os nomes que estão hoje no Telegram (ex.: trocados pelo BotFather). */
  async function syncNames() {
    const results = await Promise.all(
      bots.map((b) =>
        fetch(`/api/bots/${b.id}/name`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fromTelegram: true }),
        }).then((r) => r.ok),
      ),
    );
    const ok = results.filter(Boolean).length;
    setMsg(`Nomes atualizados do Telegram: ${ok}/${results.length}`);
    load();
  }

  async function remove(id: string) {
    if (!confirm("Excluir este bot?")) return;
    await fetch(`/api/bots/${id}`, { method: "DELETE" });
    if (editing?.id === id) setEditing(null);
    load();
  }

  return (
    <div>
      <PageHeader title="Bots" subtitle="Crie no @BotFather e monte o fluxo em timeline" />

      <div className="mb-6">
        <BotSetupGuide />
      </div>

      {msg ? <p className="mb-4 text-sm text-[#9dff14]">{msg}</p> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium text-white">Novo bot</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Nome interno</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <Label>Token do BotFather</Label>
              <Input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456:ABC..."
                required
              />
            </div>
            <div>
              <Label>Mensagem /start</Label>
              <EmojiTextArea
                rows={3}
                value={startMessage}
                onChange={(e) => setStartMessage(e.target.value)}
              />
            </div>
            <p className="text-xs text-white/40">
              Localhost: depois de conectar, deixe rodando{" "}
              <code className="rounded bg-black/40 px-1 text-[#9dff14]">npm run telegram:poll</code>
            </p>
            <Button type="submit" disabled={loading}>
              {loading ? "Validando..." : "Conectar bot"}
            </Button>
          </form>
        </Card>

        <div className="space-y-3">
          {bots.length > 0 ? (
            <div className="flex justify-end">
              <button
                type="button"
                className="text-xs text-white/50 hover:text-[#9dff14] hover:underline"
                onClick={() => void syncNames()}
                title="Usa no painel o nome que cada bot tem hoje no Telegram"
              >
                ↻ Puxar nomes do Telegram
              </button>
            </div>
          ) : null}
          {bots.map((bot) => (
            <Card key={bot.id}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-white">{bot.name}</div>
                  <div className="text-sm text-white/50">
                    @{bot.username || "—"} · {bot.channels} canais · {bot.memberships} membros
                    {typeof bot.automations === "number" ? ` · ${bot.automations} fluxos` : ""}
                  </div>
                  <div
                    className={`mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${
                      bot.isActive
                        ? "bg-[#9dff14]/15 text-[#9dff14]"
                        : "bg-white/10 text-white/50"
                    }`}
                  >
                    {bot.isActive ? "Ativo" : "Pausado"}
                  </div>
                  {vaults[bot.id] ? (
                    <button
                      type="button"
                      onClick={() => setVaultBot(bot)}
                      title={vaults[bot.id].erro || "Canal-cofre das mídias"}
                      className={`ml-2 mt-2 inline-block rounded-full px-2 py-0.5 text-xs ${vaultBadgeClass(vaults[bot.id].status)}`}
                    >
                      {vaults[bot.id].status === "quebrado" || vaults[bot.id].status === "nao_definido" ? "● " : ""}
                      {VAULT_LABEL[vaults[bot.id].status]}
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="secondary" onClick={() => openEdit(bot.id)}>
                    Editar fluxo
                  </Button>
                  <Button variant="secondary" onClick={() => void rename(bot)}>
                    Nome
                  </Button>
                  <Button variant="secondary" onClick={() => setVaultBot(bot)}>
                    Cofre
                  </Button>
                  <PhotoButton
                    endpoint={`/api/bots/${bot.id}/photo`}
                    label="Foto"
                    confirmText={`Usar esta foto no perfil do @${bot.username || bot.name}?`}
                    onDone={(m) => setMsg(`@${bot.username || bot.name}: ${m}`)}
                  />
                  <Button variant="secondary" onClick={() => toggle(bot)}>
                    {bot.isActive ? "Pausar" : "Ativar"}
                  </Button>
                  <Button variant="danger" onClick={() => remove(bot.id)}>
                    Excluir
                  </Button>
                </div>
              </div>
            </Card>
          ))}
          {bots.length === 0 ? (
            <Card>
              <p className="text-sm text-white/50">Nenhum bot conectado ainda.</p>
            </Card>
          ) : null}
        </div>
      </div>

      {vaultBot ? (
        <VaultSection
          key={vaultBot.id}
          botId={vaultBot.id}
          username={vaultBot.username}
          onChanged={() => void loadVaults()}
          onClose={() => setVaultBot(null)}
        />
      ) : null}

      {editing ? (
        <div className="mt-8 flex gap-1 border-b border-white/10">
          {(
            [
              ["start", "Cadência /start"],
              ["recovery", "Recuperação de PIX"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setEditorTab(key)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm ${
                editorTab === key
                  ? "border-[#9dff14] text-white"
                  : "border-transparent text-white/50 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {editing && editorTab === "recovery" ? (
        <div className="mt-4">
          <PixRecoveryEditor
            key={editing.id}
            botId={editing.id}
            botName={editing.name}
            otherBots={bots.filter((b) => b.id !== editing.id).map((b) => ({ id: b.id, name: b.name }))}
            onClose={() => setEditing(null)}
          />
        </div>
      ) : null}

      {editing && editorTab === "start" ? (
        <BotFlowEditor
          botId={editing.id}
          botName={editing.name}
          username={editing.username}
          mode={editing.mode}
          initialFlow={editing.flow}
          plans={editing.plans}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await load();
            await openEdit(editing.id, "start");
          }}
        />
      ) : null}
    </div>
  );
}

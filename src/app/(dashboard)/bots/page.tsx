"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { Bot as BotIcon, Hash, Image as ImageIcon, Pause, Pencil, Play, Plus, RefreshCw, Trash2, Users, Vault, Workflow } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, Label, PageHeader, Skeleton } from "@/components/ui";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { BotSetupGuide } from "@/components/setup-guide";
import { usePhotoPicker } from "@/components/photo-button";
import { VAULT_LABEL, type VaultStatus } from "@/components/vault-section";
import { confirmar, pedirTexto, toast } from "@/components/feedback";
import { ActionMenu, Sheet } from "@/components/overlays";
import { BotAvatar, fotoDoBotMudou } from "@/components/bot-avatar";

type Bot = {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  startMessage: string;
  channels: number;
  memberships: number;
  automations?: number;
  flowSteps?: number;
  modelo?: { id: string; nome: string; cor: string } | null;
};

const START_PADRAO = "Olá! Bem-vindo. Use o botão abaixo para obter acesso.";

export default function BotsPage() {
  const router = useRouter();
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [vaults, setVaults] = useState<Record<string, VaultStatus>>({});
  const [novo, setNovo] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);

  async function load() {
    const [lista, cofres] = await Promise.all([
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/vaults").then((r) => (r.ok ? r.json() : [])),
    ]);
    setBots(Array.isArray(lista) ? lista : []);
    setVaults(Object.fromEntries((cofres as { botId: string; status: VaultStatus }[]).map((v) => [v.botId, v.status])));
  }

  useEffect(() => {
    void Promise.resolve().then(load);
  }, []);

  async function toggle(bot: Bot) {
    const r = await fetch(`/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !bot.isActive }),
    });
    if (r.ok) toast.success(bot.isActive ? `@${bot.username || bot.name} pausado` : `@${bot.username || bot.name} ativado`);
    else toast.error("Não deu para mudar o status");
    void load();
  }

  async function rename(bot: Bot) {
    const next = await pedirTexto({
      titulo: "Trocar nome no Telegram",
      descricao: `Novo nome de @${bot.username || bot.name}. Aparece no topo da conversa.`,
      rotulo: "Nome",
      valor: bot.name,
      acao: "Trocar nome",
    });
    if (next === null || !next.trim() || next.trim() === bot.name) return;
    const res = await fetch(`/api/bots/${bot.id}/name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) toast.success(`Nome trocado para “${data.name}” no Telegram`);
    else toast.error(data.error || "Falha ao trocar o nome");
    void load();
  }

  /** Copia para o painel os nomes que estão hoje no Telegram (ex.: trocados pelo BotFather). */
  async function syncNames() {
    if (!bots) return;
    setSincronizando(true);
    const results = await Promise.all(
      bots.map((b) =>
        fetch(`/api/bots/${b.id}/name`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fromTelegram: true }),
        }).then((r) => r.ok),
      ),
    );
    setSincronizando(false);
    toast.success("Nomes puxados do Telegram", { descricao: `${results.filter(Boolean).length} de ${results.length} atualizados` });
    void load();
  }

  async function remove(bot: Bot) {
    const ok = await confirmar({
      titulo: `Excluir @${bot.username || bot.name}?`,
      descricao: "O bot sai do painel junto com o fluxo dele. Isso não pode ser desfeito.",
      acao: "Excluir bot",
      perigo: true,
    });
    if (!ok) return;
    const r = await fetch(`/api/bots/${bot.id}`, { method: "DELETE" });
    if (r.ok) toast.success(`@${bot.username || bot.name} excluído`);
    else toast.error("Não deu para excluir");
    void load();
  }

  return (
    <div>
      <PageHeader
        title="Bots"
        subtitle="Cada bot tem o próprio fluxo, recuperação de PIX e cofre de mídias"
        actions={
          <>
            {bots && bots.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void syncNames()}
                loading={sincronizando}
                title="Usa no painel o nome que cada bot tem hoje no Telegram"
              >
                {!sincronizando ? <RefreshCw className="h-3.5 w-3.5" /> : null} Puxar nomes
              </Button>
            ) : null}
            <Button size="sm" onClick={() => setNovo(true)}>
              <Plus className="h-3.5 w-3.5" /> Novo bot
            </Button>
          </>
        }
      />

      {bots === null ? (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[172px] rounded-xl" />
          ))}
        </div>
      ) : bots.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BotIcon className="h-4 w-4" />}
            title="Nenhum bot conectado"
            description="Crie o bot no @BotFather, cole o token e monte o fluxo de mensagens."
            action={
              <Button size="sm" onClick={() => setNovo(true)}>
                <Plus className="h-3.5 w-3.5" /> Conectar o primeiro bot
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {bots.map((bot) => (
            <BotCard
              key={bot.id}
              bot={bot}
              vault={vaults[bot.id]}
              onRename={() => void rename(bot)}
              onToggle={() => void toggle(bot)}
              onRemove={() => void remove(bot)}
            />
          ))}
        </div>
      )}

      <NovoBot open={novo} onClose={() => setNovo(false)} onCreated={(id) => router.push(`/bots/${id}`)} />
    </div>
  );
}

function BotCard({
  bot,
  vault,
  onRename,
  onToggle,
  onRemove,
}: {
  bot: Bot;
  vault?: VaultStatus;
  onRename: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const router = useRouter();
  const nome = `@${bot.username || bot.name}`;
  const foto = usePhotoPicker({
    endpoint: `/api/bots/${bot.id}/photo`,
    confirmText: `Vai para o perfil do ${nome} no Telegram.`,
    onDone: (m, ok) => {
      if (!ok) return void toast.error(m);
      toast.success(`${nome}: ${m}`);
      fotoDoBotMudou(bot.id);
    },
  });

  return (
    <div className="group relative flex flex-col rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)] transition-colors hover:border-line-strong">
      {foto.input}
      {/* o cartão inteiro abre o bot */}
      <Link href={`/bots/${bot.id}`} className="absolute inset-0 rounded-[var(--radius-card)]" aria-label={`Abrir ${bot.name}`} />

      <div className="pointer-events-none relative flex items-start gap-3 p-5 pb-4">
        <BotAvatar botId={bot.id} name={bot.name} size={40} cor={bot.modelo?.cor} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-fg transition-colors group-hover:text-white">{bot.name}</div>
          <div className="truncate text-xs text-fg-3">{nome}</div>
        </div>
        <div className="pointer-events-auto">
          <ActionMenu
            label={`Ações de ${nome}`}
            items={[
              { label: "Editar fluxo", icon: <Workflow className="h-3.5 w-3.5" />, onSelect: () => router.push(`/bots/${bot.id}`) },
              { label: "Trocar nome", icon: <Pencil className="h-3.5 w-3.5" />, onSelect: onRename },
              { label: foto.busy ? "Enviando foto…" : "Trocar foto", icon: <ImageIcon className="h-3.5 w-3.5" />, onSelect: foto.open, disabled: foto.busy },
              { label: "Canal-cofre", icon: <Vault className="h-3.5 w-3.5" />, onSelect: () => router.push(`/bots/${bot.id}?aba=config`) },
              {
                label: bot.isActive ? "Pausar bot" : "Ativar bot",
                icon: bot.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />,
                onSelect: onToggle,
              },
              "separator",
              { label: "Excluir bot", icon: <Trash2 className="h-3.5 w-3.5" />, onSelect: onRemove, danger: true },
            ]}
          />
        </div>
      </div>

      <div className="pointer-events-none relative flex flex-wrap gap-1.5 px-5">
        <Badge tone={bot.isActive ? "success" : "neutral"} dot>
          {bot.isActive ? "Ativo" : "Pausado"}
        </Badge>
        {vault ? (
          <Badge tone={vault === "ok" ? "accent" : vault === "nao_verificado" ? "warning" : "danger"}>{VAULT_LABEL[vault]}</Badge>
        ) : null}
        {bot.modelo ? <Badge>{bot.modelo.nome}</Badge> : null}
      </div>

      <div className="pointer-events-none relative mt-4 grid grid-cols-3 border-t border-line text-center">
        <Metrica icon={<Workflow className="h-3 w-3" />} valor={bot.flowSteps ?? 0} rotulo="etapas" />
        <Metrica icon={<Hash className="h-3 w-3" />} valor={bot.channels} rotulo="canais" borda />
        <Metrica icon={<Users className="h-3 w-3" />} valor={bot.memberships} rotulo="membros" borda />
      </div>
    </div>
  );
}

function Metrica({ icon, valor, rotulo, borda }: { icon: React.ReactNode; valor: number; rotulo: string; borda?: boolean }) {
  return (
    <div className={`px-2 py-3 ${borda ? "border-l border-line" : ""}`}>
      <div className="text-lg font-semibold text-fg tabular-nums">{valor}</div>
      <div className="mt-0.5 inline-flex items-center gap-1 text-2xs text-fg-4">
        {icon}
        {rotulo}
      </div>
    </div>
  );
}

function NovoBot({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [startMessage, setStartMessage] = useState(START_PADRAO);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState("");

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErro("");
    const res = await fetch("/api/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, token, startMessage }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setErro(data.error || "Erro ao criar bot");
      return;
    }
    toast.success("Bot conectado", { descricao: data.note });
    setName("");
    setToken("");
    setStartMessage(START_PADRAO);
    onClose();
    if (data.id) onCreated(data.id);
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Conectar bot"
      description="Cole o token que o @BotFather gerou."
      width={520}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancelar
          </Button>
          <Button type="submit" form="form-novo-bot" loading={loading}>
            {loading ? "Validando" : "Conectar bot"}
          </Button>
        </>
      }
    >
      <form id="form-novo-bot" onSubmit={onCreate} className="space-y-4">
        <div>
          <Label>Nome interno</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Prévias VIP" required autoFocus />
        </div>
        <div>
          <Label>Token do BotFather</Label>
          <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AAH…" className="font-mono" required />
        </div>
        <div>
          <Label>Mensagem do /start</Label>
          <EmojiTextArea rows={3} value={startMessage} onChange={(e) => setStartMessage(e.target.value)} />
        </div>
        {erro ? <p className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-300">{erro}</p> : null}
      </form>

      <div className="mt-8 border-t border-line pt-6">
        <BotSetupGuide />
      </div>
    </Sheet>
  );
}

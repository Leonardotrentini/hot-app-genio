"use client";

import { FormEvent, useEffect, useState } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ArrowRightLeft, Ban, Plus, Users } from "lucide-react";
import { Badge, Button, Input, Label, PageHeader, Segmented, Select } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { confirmar, escolher, toast } from "@/components/feedback";
import { ActionMenu, Sheet } from "@/components/overlays";
import { rotulo } from "@/lib/labels";

type Bot = { id: string; name: string };
type Channel = { id: string; title: string; botId: string; isVault?: boolean };
type Plan = { id: string; name: string; durationDays: number; botId?: string | null };
type Member = {
  id: string;
  telegramUserId: string;
  telegramUsername: string | null;
  status: string;
  expiresAt: string;
  channel: { id: string; title: string; botId: string };
  bot: { id: string; name: string };
  plan: { name: string } | null;
};
type Filtro = "active" | "expired" | "revoked" | "todos";

export default function MembersPage() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [status, setStatus] = useState<Filtro>("active");
  const [liberar, setLiberar] = useState(false);
  const [agora, setAgora] = useState(0);

  async function load(filtro: Filtro = status) {
    const qs = filtro !== "todos" ? `?status=${filtro}` : "";
    const [m, b, c, p] = await Promise.all([
      fetch(`/api/members${qs}`).then((r) => r.json()),
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
      fetch("/api/plans").then((r) => r.json()),
    ]);
    setAgora(Date.now());
    setMembers(Array.isArray(m) ? m : []);
    setBots(Array.isArray(b) ? b : []);
    setChannels((Array.isArray(c) ? (c as Channel[]) : []).filter((ch) => !ch.isVault));
    setPlans(Array.isArray(p) ? p : []);
  }

  useEffect(() => {
    void Promise.resolve().then(() => load(status));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function revoke(m: Member) {
    const ok = await confirmar({
      titulo: `Revogar o acesso de ${nomeDe(m)}?`,
      descricao: `A pessoa é removida de “${m.channel.title}” agora e perde o acesso.`,
      acao: "Revogar e remover",
      perigo: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/members/${m.id}`, { method: "DELETE" });
    if (res.ok) toast.success("Acesso revogado");
    else toast.error("Não deu para revogar");
    void load();
  }

  async function move(m: Member) {
    const options = channels.filter((c) => c.botId === m.bot.id && c.id !== m.channel.id);
    if (!options.length) {
      toast.info("Não há outro canal deste bot para mover.");
      return;
    }
    const pick = await escolher({
      titulo: "Mover para qual canal?",
      descricao: "O membro entra no canal escolhido e sai do atual.",
      opcoes: options.map((c) => ({ value: c.id, label: c.title })),
      acao: "Mover",
    });
    const alvo = options.find((c) => c.id === pick);
    if (!alvo) return;
    const res = await fetch(`/api/members/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetChannelId: alvo.id, kickFromOld: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) toast.success(`Movido para ${alvo.title}`);
    else toast.error(data.error || "Falha ao mover");
    void load();
  }

  return (
    <div>
      <PageHeader
        title="Membros"
        subtitle="Quem tem acesso aos canais, até quando, e liberação manual"
        actions={
          <Button size="sm" onClick={() => setLiberar(true)}>
            <Plus className="h-3.5 w-3.5" /> Liberar acesso
          </Button>
        }
      />

      <DataTable
        rows={members}
        rowKey={(m) => m.id}
        search={(m) => `${m.telegramUsername ?? ""} ${m.telegramUserId} ${m.channel.title} ${m.bot.name} ${m.plan?.name ?? ""}`}
        searchPlaceholder="Buscar @usuário, ID, canal ou plano"
        initialSort={{ key: "expira", dir: "asc" }}
        toolbar={
          <Segmented
            value={status}
            onChange={(v) => {
              setMembers(null);
              setStatus(v);
            }}
            options={[
              { value: "active", label: "Ativos" },
              { value: "expired", label: "Expirados" },
              { value: "revoked", label: "Revogados" },
              { value: "todos", label: "Todos" },
            ]}
          />
        }
        empty={{
          icon: <Users className="h-4 w-4" />,
          title: "Nenhum membro neste filtro",
          description: "Quem compra entra aqui sozinho. Você também pode liberar à mão.",
        }}
        columns={[
          {
            key: "membro",
            header: "Membro",
            sort: (m) => nomeDe(m).toLowerCase(),
            cell: (m) => (
              <div className="min-w-0">
                <div className="truncate font-medium text-fg">{nomeDe(m)}</div>
                {m.telegramUsername ? <div className="font-mono text-2xs text-fg-4">{m.telegramUserId}</div> : null}
              </div>
            ),
          },
          {
            key: "canal",
            header: "Canal",
            sort: (m) => m.channel.title.toLowerCase(),
            cell: (m) => (
              <div className="min-w-0">
                <div className="truncate text-fg-2">{m.channel.title}</div>
                <div className="truncate text-2xs text-fg-4">{m.bot.name}</div>
              </div>
            ),
          },
          {
            key: "plano",
            header: "Plano",
            hideOnMobile: true,
            cell: (m) => <span className="text-fg-2">{m.plan?.name ?? <span className="text-fg-4">Manual</span>}</span>,
          },
          {
            key: "expira",
            header: "Expira",
            sort: (m) => new Date(m.expiresAt).getTime(),
            cell: (m) => <Expira m={m} agora={agora} />,
          },
          {
            key: "status",
            header: "Status",
            sort: (m) => m.status,
            cell: (m) => {
              const r = rotulo("membro", m.status);
              return (
                <Badge tone={r.tone} dot>
                  {r.label}
                </Badge>
              );
            },
          },
          {
            key: "acoes",
            header: "",
            align: "right",
            className: "w-12",
            cell: (m) =>
              m.status === "active" ? (
                <ActionMenu
                  label={`Ações de ${nomeDe(m)}`}
                  items={[
                    { label: "Mover de canal", icon: <ArrowRightLeft className="h-3.5 w-3.5" />, onSelect: () => void move(m) },
                    "separator",
                    { label: "Revogar acesso", icon: <Ban className="h-3.5 w-3.5" />, onSelect: () => void revoke(m), danger: true },
                  ]}
                />
              ) : null,
          },
        ]}
      />

      <LiberarSheet
        key={liberar ? "aberto" : "fechado"}
        open={liberar}
        bots={bots}
        channels={channels}
        plans={plans}
        onClose={() => setLiberar(false)}
        onDone={() => {
          setLiberar(false);
          void load();
        }}
      />
    </div>
  );
}

const nomeDe = (m: Member) => (m.telegramUsername ? `@${m.telegramUsername}` : m.telegramUserId);

function Expira({ m, agora }: { m: Member; agora: number }) {
  const d = new Date(m.expiresAt);
  const dias = (d.getTime() - agora) / 86_400_000;
  const perto = m.status === "active" && dias >= 0 && dias < 3;
  return (
    <div title={format(d, "dd/MM/yyyy HH:mm")}>
      <div className={`tabular-nums ${perto ? "text-amber-300" : "text-fg-2"}`}>{format(d, "dd/MM/yy")}</div>
      <div className="text-2xs text-fg-4">
        {dias >= 0 ? "em " : "há "}
        {formatDistanceToNowStrict(d, { locale: ptBR })}
      </div>
    </div>
  );
}

function LiberarSheet({
  open,
  bots,
  channels,
  plans,
  onClose,
  onDone,
}: {
  open: boolean;
  bots: Bot[];
  channels: Channel[];
  plans: Plan[];
  onClose: () => void;
  onDone: () => void;
}) {
  const primeiroBot = bots[0]?.id || "";
  const [form, setForm] = useState({
    botId: primeiroBot,
    channelId: channels.find((c) => c.botId === primeiroBot)?.id || "",
    planId: "",
    telegramUserId: "",
    telegramUsername: "",
    durationDays: 30,
  });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const canais = channels.filter((c) => !form.botId || c.botId === form.botId);
  const planos = plans.filter((p) => !p.botId || p.botId === form.botId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (!form.channelId) {
      setErro("Escolha o canal.");
      return;
    }
    setSalvando(true);
    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        planId: form.planId || undefined,
        telegramUsername: form.telegramUsername.replace(/^@/, "") || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSalvando(false);
    if (!res.ok) {
      setErro(data.error || "Erro ao liberar");
      return;
    }
    toast.success("Acesso liberado");
    onDone();
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Liberar acesso"
      description="Coloca alguém no canal sem passar pelo pagamento."
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-liberar" loading={salvando}>
            Liberar acesso
          </Button>
        </>
      }
    >
      <form id="form-liberar" onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Bot</Label>
            <Select
              value={form.botId}
              onChange={(e) =>
                setForm({ ...form, botId: e.target.value, channelId: channels.find((c) => c.botId === e.target.value)?.id || "", planId: "" })
              }
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Canal</Label>
            <Select value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })}>
              {canais.length === 0 ? <option value="">Nenhum canal</option> : null}
              {canais.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 border-t border-line pt-4">
          <div>
            <Label>ID do Telegram</Label>
            <Input
              className="font-mono"
              inputMode="numeric"
              value={form.telegramUserId}
              onChange={(e) => setForm({ ...form, telegramUserId: e.target.value.trim() })}
              placeholder="123456789"
              required
              autoFocus
            />
          </div>
          <div>
            <Label>@usuário</Label>
            <Input value={form.telegramUsername} onChange={(e) => setForm({ ...form, telegramUsername: e.target.value })} placeholder="opcional" />
          </div>
        </div>
        <div className="grid grid-cols-[1fr_120px] gap-3 border-t border-line pt-4">
          <div>
            <Label>Plano</Label>
            <Select
              value={form.planId}
              onChange={(e) => {
                const plan = plans.find((p) => p.id === e.target.value);
                setForm({ ...form, planId: e.target.value, durationDays: plan?.durationDays || form.durationDays });
              }}
            >
              <option value="">Sem plano</option>
              {planos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.durationDays}d)
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Dias</Label>
            <Input type="number" min={1} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) || 1 })} />
          </div>
        </div>
        {erro ? <p className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-300">{erro}</p> : null}
      </form>
    </Sheet>
  );
}

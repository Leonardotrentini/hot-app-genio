"use client";

import { FormEvent, useEffect, useState } from "react";
import { Eye, EyeOff, Gem, Gift, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Input, Label, PageHeader, Segmented, Select } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { confirmar, toast } from "@/components/feedback";
import { ActionMenu, Sheet } from "@/components/overlays";
import { BonusEditor } from "@/components/bonus-editor";
import { EmojiInput, EmojiTextArea } from "@/components/emoji-textarea";
import { lerBonus, problemaDoBonus, type Bonus } from "@/lib/bonus";
import { opcoes, texto } from "@/lib/labels";

type Bot = { id: string; name: string };
type Channel = { id: string; title: string; botId: string; isVault?: boolean };
type Plan = {
  id: string;
  name: string;
  priceCents: number;
  durationDays: number;
  billingType: string;
  deliveryType: string;
  channelId: string | null;
  accessMethod: string;
  isActive: boolean;
  botId?: string | null;
  deliveryMessage?: string | null;
  deliveryLink?: string | null;
  bonusJson?: string | null;
  amplopayExternalId?: string | null;
  amplopayCheckoutUrl?: string | null;
  amplopaySyncedAt?: string | null;
  bot?: { name: string } | null;
  channel?: { title: string } | null;
  _count?: { orders: number };
};

type Form = {
  botId: string;
  name: string;
  price: string;
  durationDays: number;
  billingType: string;
  deliveryType: string;
  channelId: string;
  accessMethod: string;
  deliveryMessage: string;
  deliveryLink: string;
  bonus: Bonus[];
};

const FORM_VAZIO: Form = {
  botId: "",
  name: "",
  price: "19,90",
  durationDays: 30,
  billingType: "one_time",
  deliveryType: "channel",
  channelId: "",
  accessMethod: "invite_link",
  deliveryMessage: "",
  deliveryLink: "",
  bonus: [],
};

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const duracao = (d: number) => (d >= 3650 ? "Vitalício" : d === 1 ? "1 dia" : `${d} dias`);

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [filtro, setFiltro] = useState<"ativos" | "todos">("ativos");
  /** null = painel fechado; "novo" = criando; id = editando */
  const [aberto, setAberto] = useState<string | null>(null);

  async function load() {
    const [p, b, c] = await Promise.all([
      fetch("/api/plans").then((r) => r.json()),
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
    ]);
    setPlans(Array.isArray(p) ? p : []);
    setBots(Array.isArray(b) ? b : []);
    // canais-cofre nunca aparecem como opção de entrega
    setChannels((Array.isArray(c) ? (c as Channel[]) : []).filter((ch) => !ch.isVault));
  }

  useEffect(() => {
    void Promise.resolve().then(load);
  }, []);

  async function toggleActive(p: Plan) {
    const res = await fetch(`/api/plans/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    if (res.ok) toast.success(p.isActive ? `“${p.name}” saiu da venda` : `“${p.name}” voltou para a venda`);
    else toast.error("Não deu para alterar o plano");
    void load();
  }

  async function removePlan(p: Plan) {
    const ok = await confirmar({
      titulo: `Excluir o plano “${p.name}”?`,
      descricao: "Isso não pode ser desfeito. Se ele já tem pedidos, prefira desativar.",
      acao: "Excluir plano",
      perigo: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/plans/${p.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) toast.success(`“${p.name}” excluído`);
    else toast.error(data.error || "Falha ao excluir");
    void load();
  }

  const lista = plans ? plans.filter((p) => filtro === "todos" || p.isActive) : null;
  const editando = aberto && aberto !== "novo" ? plans?.find((p) => p.id === aberto) ?? null : null;

  return (
    <div>
      <PageHeader
        title="Planos"
        subtitle="O que o bot vende: preço, duração e como o acesso é entregue"
        actions={
          <Button size="sm" onClick={() => setAberto("novo")}>
            <Plus className="h-3.5 w-3.5" /> Novo plano
          </Button>
        }
      />

      <DataTable
        rows={lista}
        rowKey={(p) => p.id}
        onRowClick={(p) => setAberto(p.id)}
        search={(p) => `${p.name} ${p.bot?.name ?? ""} ${p.channel?.title ?? ""}`}
        searchPlaceholder="Buscar plano, bot ou canal"
        initialSort={{ key: "preco", dir: "asc" }}
        toolbar={
          <Segmented
            value={filtro}
            onChange={setFiltro}
            options={[
              { value: "ativos", label: "À venda" },
              { value: "todos", label: "Todos" },
            ]}
          />
        }
        empty={{
          icon: <Gem className="h-4 w-4" />,
          title: "Nenhum plano",
          description: "Crie o primeiro produto que o bot vai oferecer.",
          action: (
            <Button size="sm" onClick={() => setAberto("novo")}>
              <Plus className="h-3.5 w-3.5" /> Novo plano
            </Button>
          ),
        }}
        columns={[
          {
            key: "nome",
            header: "Plano",
            sort: (p) => p.name.toLowerCase(),
            cell: (p) => (
              <div className={`min-w-0 ${p.isActive ? "" : "opacity-55"}`}>
                <div className="truncate font-medium text-fg">{p.name}</div>
                <div className="truncate text-xs text-fg-3">{p.bot?.name ?? "Todos os bots"}</div>
              </div>
            ),
          },
          {
            key: "preco",
            header: "Preço",
            align: "right",
            sort: (p) => p.priceCents,
            cell: (p) => <span className="font-medium text-fg tabular-nums">{brl(p.priceCents)}</span>,
          },
          {
            key: "duracao",
            header: "Duração",
            sort: (p) => p.durationDays,
            hideOnMobile: true,
            cell: (p) => (
              <div>
                <div className="text-fg-2">{duracao(p.durationDays)}</div>
                <div className="text-2xs text-fg-4">{texto("cobranca", p.billingType)}</div>
              </div>
            ),
          },
          {
            key: "entrega",
            header: "Entrega",
            hideOnMobile: true,
            cell: (p) => (
              <div className="min-w-0">
                <div className="truncate text-fg-2">
                  {p.deliveryType === "channel" && p.channel ? p.channel.title : texto("entrega", p.deliveryType)}
                </div>
                {p.deliveryType === "channel" ? <div className="text-2xs text-fg-4">{texto("acesso", p.accessMethod)}</div> : null}
                {lerBonus(p.bonusJson).length ? (
                  <div className="mt-0.5 flex items-center gap-1 text-2xs text-accent">
                    <Gift className="h-3 w-3 shrink-0" />
                    <span className="truncate">{lerBonus(p.bonusJson).map((b) => b.nome).join(", ")}</span>
                  </div>
                ) : null}
              </div>
            ),
          },
          {
            key: "pedidos",
            header: "Pedidos",
            align: "right",
            sort: (p) => p._count?.orders ?? 0,
            hideOnMobile: true,
            cell: (p) => <span className="text-fg-2 tabular-nums">{p._count?.orders ?? 0}</span>,
          },
          {
            key: "status",
            header: "Status",
            sort: (p) => (p.isActive ? 0 : 1),
            cell: (p) => (
              <div className="flex flex-wrap gap-1">
                <Badge tone={p.isActive ? "success" : "neutral"} dot>
                  {p.isActive ? "À venda" : "Desativado"}
                </Badge>
                {p.amplopayExternalId && !p.amplopaySyncedAt ? <Badge tone="warning">AmploPay pendente</Badge> : null}
              </div>
            ),
          },
          {
            key: "acoes",
            header: "",
            align: "right",
            className: "w-12",
            cell: (p) => (
              <div onClick={(e) => e.stopPropagation()}>
                <ActionMenu
                  label={`Ações de ${p.name}`}
                  items={[
                    { label: "Editar", icon: <Pencil className="h-3.5 w-3.5" />, onSelect: () => setAberto(p.id) },
                    {
                      label: p.isActive ? "Tirar da venda" : "Voltar para a venda",
                      icon: p.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />,
                      onSelect: () => void toggleActive(p),
                    },
                    "separator",
                    { label: "Excluir plano", icon: <Trash2 className="h-3.5 w-3.5" />, onSelect: () => void removePlan(p), danger: true },
                  ]}
                />
              </div>
            ),
          },
        ]}
      />

      <PlanoSheet
        key={aberto ?? "fechado"}
        open={aberto !== null}
        plano={editando}
        bots={bots}
        channels={channels}
        onClose={() => setAberto(null)}
        onSaved={() => {
          setAberto(null);
          void load();
        }}
      />
    </div>
  );
}

function PlanoSheet({
  open,
  plano,
  bots,
  channels,
  onClose,
  onSaved,
}: {
  open: boolean;
  plano: Plan | null;
  bots: Bot[];
  channels: Channel[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() =>
    plano
      ? {
          botId: plano.botId || "",
          name: plano.name,
          price: (plano.priceCents / 100).toFixed(2).replace(".", ","),
          durationDays: plano.durationDays,
          billingType: plano.billingType,
          deliveryType: plano.deliveryType,
          channelId: plano.channelId || "",
          accessMethod: plano.accessMethod || "invite_link",
          deliveryMessage: plano.deliveryMessage || "",
          deliveryLink: plano.deliveryLink || "",
          bonus: lerBonus(plano.bonusJson),
        }
      : { ...FORM_VAZIO, botId: bots[0]?.id || "" },
  );
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const canais = channels.filter((c) => !form.botId || c.botId === form.botId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErro("");
    // Enter num campo também envia o formulário
    if (enviando) {
      setErro("Espere os arquivos do bônus terminarem de subir.");
      return;
    }
    const priceCents = Math.round(Number(form.price.replace(/\./g, "").replace(",", ".")) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      setErro("Preço inválido. Use, por exemplo, 19,90.");
      return;
    }
    if (form.deliveryType === "channel" && !form.channelId) {
      setErro("Escolha o canal que o plano libera.");
      return;
    }
    if (form.deliveryType === "link" && !/^https?:\/\/\S+$/i.test(form.deliveryLink.trim())) {
      setErro("Coloque o link que a pessoa recebe, começando com https://");
      return;
    }
    const problema = form.bonus.map(problemaDoBonus).find(Boolean);
    if (problema) {
      setErro(problema);
      return;
    }
    setSalvando(true);
    const body = {
      botId: form.botId || null,
      name: form.name,
      priceCents,
      durationDays: form.durationDays,
      billingType: form.billingType,
      deliveryType: form.deliveryType,
      channelId: form.deliveryType === "channel" ? form.channelId || null : null,
      accessMethod: form.accessMethod,
      deliveryMessage: form.deliveryMessage || null,
      deliveryLink: form.deliveryType === "link" ? form.deliveryLink.trim() : null,
      bonus: form.bonus,
    };
    const res = await fetch(plano ? `/api/plans/${plano.id}` : "/api/plans", {
      method: plano ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setSalvando(false);
    if (!res.ok) {
      setErro(data.error || "Erro ao salvar");
      return;
    }
    if (plano) {
      if (data.warning) toast.info("Plano salvo", { descricao: `AmploPay: ${String(data.warning).slice(0, 140)}` });
      else toast.success("Plano salvo");
    } else {
      const sync = data.amplopaySync;
      if (sync?.error) toast.info("Plano criado", { descricao: `Sync AmploPay: ${String(sync.error).slice(0, 140)}` });
      else toast.success("Plano criado", { descricao: sync?.ok ? "Sincronizado na AmploPay." : undefined });
    }
    onSaved();
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={plano ? "Editar plano" : "Novo plano"}
      description={plano ? plano.name : "Produto que o bot oferece depois do /start e nas etapas do fluxo."}
      width={520}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-plano" loading={salvando} disabled={enviando} title={enviando ? "Espere os arquivos do bônus terminarem de subir" : undefined}>
            {plano ? "Salvar alterações" : "Criar plano"}
          </Button>
        </>
      }
    >
      <form id="form-plano" onSubmit={onSubmit} className="space-y-5">
        <section className="space-y-4">
          <div>
            <Label>Nome</Label>
            <EmojiInput value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: VIP 30 dias" required autoFocus />
          </div>
          <div>
            <Label>Bot</Label>
            <Select value={form.botId} onChange={(e) =>
                // mídia e canal são do bot: trocar o bot limpa os dois, inclusive nos bônus
                setForm({ ...form, botId: e.target.value, channelId: "", bonus: form.bonus.map((b) => ({ ...b, midiaIds: [], canalId: null })) })
              }>
              <option value="">Todos os bots</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3 border-t border-line pt-5">
          <div>
            <Label>Preço</Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-fg-4">R$</span>
              <Input className="pl-9 tabular-nums" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </div>
          </div>
          <div>
            <Label>Duração (dias)</Label>
            <Input type="number" min={1} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) || 1 })} />
          </div>
          <div className="col-span-2">
            <Label>Cobrança</Label>
            <Segmented
              value={form.billingType}
              onChange={(v) => setForm({ ...form, billingType: v })}
              options={opcoes("cobranca")}
            />
          </div>
        </section>

        <section className="space-y-4 border-t border-line pt-5">
          <div>
            <Label>Como entregar</Label>
            <Select value={form.deliveryType} onChange={(e) => setForm({ ...form, deliveryType: e.target.value })}>
              <option value="channel">Acesso a um canal</option>
              <option value="link">Link</option>
              <option value="message">Mensagem</option>
              <option value="manual">Manual (entrego eu)</option>
            </Select>
          </div>
          {form.deliveryType === "channel" ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Canal</Label>
                <Select value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })}>
                  <option value="">Escolha…</option>
                  {canais.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Acesso</Label>
                <Select value={form.accessMethod} onChange={(e) => setForm({ ...form, accessMethod: e.target.value })}>
                  {opcoes("acesso").map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          ) : null}
          {form.deliveryType === "link" ? (
            <div>
              <Label>Link</Label>
              <Input type="url" value={form.deliveryLink} onChange={(e) => setForm({ ...form, deliveryLink: e.target.value })} placeholder="https://…" />
            </div>
          ) : null}
          <div>
            <Label>Mensagem depois do pagamento</Label>
            <EmojiTextArea
              rows={3}
              value={form.deliveryMessage}
              onChange={(e) => setForm({ ...form, deliveryMessage: e.target.value })}
              placeholder={form.deliveryType === "channel" ? "Opcional." : "O que a pessoa recebe ao pagar."}
            />
            {form.deliveryType === "channel" || form.deliveryType === "link" ? (
              <p className="mt-1.5 text-2xs text-fg-4">O link de acesso vai no final desta mensagem, sozinho.</p>
            ) : null}
          </div>
        </section>

        <BonusEditor
          botId={form.botId}
          canais={form.botId ? canais.filter((c) => form.deliveryType !== "channel" || c.id !== form.channelId) : []}
          value={form.bonus}
          onChange={(fn) => setForm((f) => ({ ...f, bonus: fn(f.bonus) }))}
          onEnviando={setEnviando}
        />

        {erro ? <p className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs text-red-300">{erro}</p> : null}
      </form>
    </Sheet>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";

type Bot = { id: string; name: string; username: string | null };
type Channel = {
  id: string;
  title: string;
  botId: string;
  chatId: string;
  isVault?: boolean;
};
type Plan = {
  id: string;
  name: string;
  botId: string | null;
  channelId: string | null;
  extraChannelIdsJson?: string | null;
  durationDays: number;
  deliveryType: string;
  isActive: boolean;
  bot?: { id: string; name: string } | null;
  channel?: { id: string; title: string; chatId?: string } | null;
  _count?: { orders: number };
};

type Payer = {
  telegramUserId: string;
  telegramUsername: string | null;
  ordersCount: number;
  lastPaidAt: string | null;
  totalCents: number;
  activeAccess: Array<{ channelId: string; expiresAt: string }>;
};

type PayersPayload = {
  plan: {
    id: string;
    name: string;
    botId: string | null;
    durationDays: number;
    channelId: string | null;
    deliveryChannels: Array<{
      id: string;
      title: string;
      chatId: string;
      telegramMembers: number | null;
      trackedActive: number;
    }>;
  };
  syncedPaid: number;
  paidOrdersCount: number;
  payersCount: number;
  payers: Payer[];
};

function parseExtra(raw?: string | null): string[] {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function DeliveriesPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [msg, setMsg] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingPayers, setLoadingPayers] = useState(false);
  const [applying, setApplying] = useState(false);
  const [payersData, setPayersData] = useState<PayersPayload | null>(null);

  const [rule, setRule] = useState({
    channelId: "",
    extraChannelIds: [] as string[],
    durationDays: 30,
  });

  async function loadBase() {
    const [c, p] = await Promise.all([
      fetch("/api/channels").then((r) => r.json()),
      fetch("/api/plans").then((r) => r.json()),
    ]);
    setChannels(c);
    setPlans(p);
    setSelectedPlanId((prev) => prev || p[0]?.id || "");
  }

  useEffect(() => {
    loadBase();
  }, []);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || null,
    [plans, selectedPlanId],
  );

  const botChannels = useMemo(() => {
    if (!selectedPlan?.botId) {
      return channels.filter((c) => !c.chatId.startsWith("pending:") && !c.isVault);
    }
    return channels.filter(
      (c) => c.botId === selectedPlan.botId && !c.chatId.startsWith("pending:") && !c.isVault,
    );
  }, [channels, selectedPlan]);

  useEffect(() => {
    if (!selectedPlan) return;
    setRule({
      channelId: selectedPlan.channelId || "",
      extraChannelIds: parseExtra(selectedPlan.extraChannelIdsJson).filter(
        (id) => id !== selectedPlan.channelId,
      ),
      durationDays: selectedPlan.durationDays || 30,
    });
  }, [selectedPlan]);

  async function loadPayers(sync = false) {
    if (!selectedPlanId) return;
    setLoadingPayers(true);
    setMsg("");
    try {
      const res = await fetch(
        `/api/deliveries/payers?planId=${encodeURIComponent(selectedPlanId)}${sync ? "&sync=1" : ""}`,
      );
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || "Falha ao carregar pagantes");
        return;
      }
      setPayersData(data);
      if (sync) {
        setMsg(
          data.syncedPaid
            ? `Sync AmploPay: ${data.syncedPaid} pagamento(s) confirmado(s) · ${data.payersCount} pagante(s)`
            : `Sync AmploPay ok · ${data.payersCount} pagante(s) deste produto`,
        );
      }
    } finally {
      setLoadingPayers(false);
    }
  }

  useEffect(() => {
    if (!selectedPlanId) {
      setPayersData(null);
      return;
    }
    void loadPayers(false);
    // Tempo real no painel: atualiza lista a cada 20s (entrega em si é webhook + cron)
    const timer = setInterval(() => {
      void loadPayers(false);
    }, 20000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlanId]);

  function toggleExtra(channelId: string) {
    setRule((r) => ({
      ...r,
      extraChannelIds: r.extraChannelIds.includes(channelId)
        ? r.extraChannelIds.filter((id) => id !== channelId)
        : [...r.extraChannelIds, channelId],
    }));
  }

  async function saveRule(silent = false) {
    if (!selectedPlan) return false;
    setSaving(true);
    if (!silent) setMsg("");
    try {
      const extra = rule.extraChannelIds.filter((id) => id && id !== rule.channelId);
      const res = await fetch(`/api/plans/${selectedPlan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId: rule.channelId || null,
          extraChannelIds: extra,
          durationDays: rule.durationDays,
          deliveryType: "channel",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || "Falha ao salvar regra");
        return false;
      }
      if (!silent) {
        setMsg(
          `Regra salva: quem pagar "${selectedPlan.name}" → canal(is) por ${rule.durationDays} dia(s)`,
        );
      }
      await loadBase();
      if (!silent) await loadPayers(false);
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function applyToPayers(action: "grant" | "revoke") {
    if (!selectedPlan?.botId) {
      setMsg("Produto sem bot vinculado");
      return;
    }
    const channelIds = [rule.channelId, ...rule.extraChannelIds].filter(Boolean);
    if (channelIds.length === 0) {
      setMsg("Selecione o canal entregável");
      return;
    }
    setApplying(true);
    setMsg("");
    try {
      const saved = await saveRule(true);
      if (!saved) return;
      const res = await fetch("/api/deliveries/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audience: "plan_payers",
          botId: selectedPlan.botId,
          planId: selectedPlan.id,
          channelIds,
          action,
          durationDays: rule.durationDays,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || "Falha ao aplicar nos pagantes");
        return;
      }
      setMsg(
        `${action === "grant" ? "Liberados" : "Removidos"}: ${data.okCount} · falhas ${data.failCount} · pagantes ${data.audienceCount}`,
      );
      await loadPayers(false);
    } finally {
      setApplying(false);
    }
  }

  const destinationLabel = useMemo(() => {
    const ids = [rule.channelId, ...rule.extraChannelIds].filter(Boolean);
    const titles = ids
      .map((id) => channels.find((c) => c.id === id)?.title)
      .filter(Boolean);
    return titles.length ? titles.join(" + ") : "nenhum canal";
  }, [rule, channels]);

  return (
    <div>
      <PageHeader
        title="Entregas"
        subtitle="Salve a regra uma vez — pagamento libera o canal sozinho (webhook + cron a cada 5 min)"
      />

      {msg ? <p className="mb-4 text-sm text-accent">{msg}</p> : null}

      <Card className="mb-6 space-y-3 border border-accent/20 bg-accent/5">
        <p className="text-sm text-white/80">
          Automático: pagou no bot → AmploPay confirma → invite do canal na hora. Sem renovar →
          remove ao fim dos dias. A lista abaixo atualiza sozinha.
        </p>
        <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <Label>Produto (AmploPay / plano)</Label>
            <Select
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(e.target.value)}
            >
              <option value="">Selecione o produto</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p._count?.orders != null ? ` · ${p._count.orders} pedidos` : ""}
                </option>
              ))}
            </Select>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={!selectedPlanId || loadingPayers}
            onClick={() => void loadPayers(false)}
          >
            {loadingPayers ? "Atualizando..." : "Atualizar agora"}
          </Button>
        </div>
      </Card>

      {!selectedPlan ? (
        <Card>
          <p className="text-sm text-white/50">Escolha um produto para configurar a entrega.</p>
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="space-y-4">
            <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Regra deste produto</h2>
            <Card className="space-y-3">
              <p className="text-sm text-white/70">
                Quem pagar <span className="text-white">{selectedPlan.name}</span> →{" "}
                <span className="text-accent">{destinationLabel}</span> por{" "}
                <span className="text-white">{rule.durationDays}</span> dia(s)
              </p>

              <div>
                <Label>Canal destino (entregável)</Label>
                <Select
                  value={rule.channelId}
                  onChange={(e) => setRule({ ...rule, channelId: e.target.value })}
                >
                  <option value="">Selecione</option>
                  {botChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Label>Canais extras (opcional)</Label>
                <div className="mt-1 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-line bg-black/20 p-2">
                  {botChannels
                    .filter((c) => c.id !== rule.channelId)
                    .map((c) => (
                      <label key={c.id} className="flex items-center gap-2 text-sm text-white/70">
                        <input
                          type="checkbox"
                          checked={rule.extraChannelIds.includes(c.id)}
                          onChange={() => toggleExtra(c.id)}
                        />
                        {c.title}
                      </label>
                    ))}
                  {botChannels.filter((c) => c.id !== rule.channelId).length === 0 ? (
                    <p className="text-xs text-white/40">Nenhum outro canal neste bot.</p>
                  ) : null}
                </div>
              </div>

              <div>
                <Label>Tempo de acesso (dias)</Label>
                <Input
                  type="number"
                  min={1}
                  value={rule.durationDays}
                  onChange={(e) =>
                    setRule({ ...rule, durationDays: Number(e.target.value) || 1 })
                  }
                />
                <p className="mt-1 text-[11px] text-white/40">
                  Novos pagamentos usam esta regra automaticamente. Botões abaixo só para
                  reaplicar em quem já pagou antes.
                </p>
              </div>

              {(payersData?.plan.deliveryChannels || []).length ? (
                <div className="rounded-lg border border-line bg-black/20 p-3 text-xs text-white/60">
                  <div className="mb-1 font-medium text-white/80">Assinantes nos canais</div>
                  {payersData?.plan.deliveryChannels.map((ch) => (
                    <div key={ch.id} className="mt-1">
                      {ch.title}: {ch.trackedActive} ativos no sistema
                      {ch.telegramMembers != null ? ` · ~${ch.telegramMembers} no Telegram` : ""}
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={saving || applying} onClick={() => void saveRule()}>
                  {saving ? "Salvando..." : "Salvar regra (automático)"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving || applying || !payersData?.payersCount}
                  onClick={() => void applyToPayers("grant")}
                  title="Só se precisar liberar quem já pagou antes da regra"
                >
                  {applying ? "Aplicando..." : `Reaplicar em ${payersData?.payersCount || 0}`}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={saving || applying || !payersData?.payersCount}
                  onClick={() => void applyToPayers("revoke")}
                >
                  Remover acesso
                </Button>
              </div>
            </Card>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-medium tracking-[-0.01em] text-white">Quem pagou este produto</h2>
                <p className="text-xs text-white/45">
                  {payersData
                    ? `${payersData.payersCount} pessoa(s) · ${payersData.paidOrdersCount} pedido(s) pago(s)`
                    : "Carregando..."}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              {(payersData?.payers || []).map((p) => (
                <Card key={p.telegramUserId}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm text-white">
                        {p.telegramUsername ? `@${p.telegramUsername}` : "sem @"} ·{" "}
                        <span className="text-white/50">{p.telegramUserId}</span>
                      </div>
                      <div className="mt-1 text-xs text-white/50">
                        {p.ordersCount} pagamento(s) · {formatBRL(p.totalCents)}
                        {p.lastPaidAt
                          ? ` · último ${new Date(p.lastPaidAt).toLocaleString("pt-BR")}`
                          : ""}
                      </div>
                      {p.activeAccess.length ? (
                        <div className="mt-1 text-[11px] text-accent/80">
                          acesso ativo até{" "}
                          {p.activeAccess
                            .map((a) => new Date(a.expiresAt).toLocaleDateString("pt-BR"))
                            .join(", ")}
                        </div>
                      ) : (
                        <div className="mt-1 text-[11px] text-amber-300/80">sem membership ativa</div>
                      )}
                    </div>
                  </div>
                </Card>
              ))}

              {!loadingPayers && payersData && payersData.payers.length === 0 ? (
                <Card>
                  <p className="text-sm text-white/50">
                    Nenhum pagamento confirmado deste produto ainda. Use “Puxar status AmploPay” se
                    houver PIX pendente.
                  </p>
                </Card>
              ) : null}

              {loadingPayers ? (
                <Card>
                  <p className="text-sm text-white/50">Carregando pagantes...</p>
                </Card>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

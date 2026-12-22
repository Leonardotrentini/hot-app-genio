"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Hash, Pause, Play, Settings2, Trash2, Users, Wallet, Workflow } from "lucide-react";
import { Badge, Button, Card, CardHeader, Skeleton } from "@/components/ui";
import { etapasParaBotao, FlowStepsEditor } from "@/components/flow-steps-editor";
import { PixRecoveryEditor } from "@/components/pix-recovery-editor";
import { VaultSection, VAULT_LABEL, type VaultStatus } from "@/components/vault-section";
import { usePhotoPicker } from "@/components/photo-button";
import { confirmar, pedirTexto, toast } from "@/components/feedback";
import type { MidiaItem } from "@/components/midia-picker";
import type { EtapaBotao, PlanoBotao } from "@/components/botoes-editor";
import { StartMessageCampos, StartMessagePreview, StartMessageSalvar, useStartMessage, type StartConfig } from "@/components/start-message";
import { SilencioCard, type SilencioConfig } from "@/components/silencio-card";
import { AutoRespostaCard, type AutoRespostaConfig } from "@/components/auto-resposta-card";
import { BotAvatar, fotoDoBotMudou } from "@/components/bot-avatar";

type BotDetail = StartConfig & AutoRespostaConfig & SilencioConfig & {
  id: string;
  name: string;
  username: string | null;
  isActive: boolean;
  channels: { id: string; title: string }[];
  memberships: number;
  plans: { id: string; name: string; priceCents: number }[];
};
type BotLite = { id: string; name: string };

const ABAS = [
  { id: "fluxo", label: "Fluxo", icon: Workflow },
  { id: "recuperacao", label: "Recuperação de PIX", icon: Wallet },
  { id: "config", label: "Configurações", icon: Settings2 },
] as const;
type Aba = (typeof ABAS)[number]["id"];

function BotPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const aba = (ABAS.some((a) => a.id === params.get("aba")) ? params.get("aba") : "fluxo") as Aba;

  const [bot, setBot] = useState<BotDetail | null>(null);
  const [outros, setOutros] = useState<BotLite[]>([]);
  const [cofre, setCofre] = useState<VaultStatus | null>(null);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    const [r, lista, cofres] = await Promise.all([
      fetch(`/api/bots/${id}`),
      fetch("/api/bots").then((x) => (x.ok ? x.json() : [])),
      fetch("/api/vaults").then((x) => (x.ok ? x.json() : [])),
    ]);
    const d = await r.json();
    if (!r.ok) {
      setErro(d.error || "Bot não encontrado");
      return;
    }
    setBot(d);
    setOutros((lista as BotLite[]).filter((b) => b.id !== id));
    setCofre((cofres as { botId: string; status: VaultStatus }[]).find((c) => c.botId === id)?.status ?? null);
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(carregar);
  }, [carregar]);

  function irPara(a: Aba) {
    const q = new URLSearchParams(params.toString());
    if (a === "fluxo") q.delete("aba");
    else q.set("aba", a);
    router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
  }

  if (erro) {
    return (
      <Card>
        <p className="text-sm text-red-300">{erro}</p>
        <Link href="/bots" className="mt-3 inline-block text-sm text-fg-2 hover:text-fg">
          ← Voltar para Bots
        </Link>
      </Card>
    );
  }

  return (
    <div>
      <Link href="/bots" className="mb-5 inline-flex items-center gap-1.5 text-xs text-fg-3 transition-colors hover:text-fg">
        <ArrowLeft className="h-3.5 w-3.5" /> Bots
      </Link>

      {/* cabeçalho do bot */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        {bot ? (
          <div className="flex min-w-0 items-center gap-3.5">
            <BotAvatar botId={bot.id} name={bot.name} size={48} />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-[-0.02em] text-fg">{bot.name}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-3">
                <span>@{bot.username || "—"}</span>
                <Badge tone={bot.isActive ? "success" : "neutral"} dot>
                  {bot.isActive ? "Ativo" : "Pausado"}
                </Badge>
                {cofre ? (
                  <button type="button" onClick={() => irPara("config")}>
                    <Badge tone={cofre === "ok" ? "accent" : cofre === "nao_verificado" ? "warning" : "danger"}>{VAULT_LABEL[cofre]}</Badge>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3.5">
            <Skeleton className="h-12 w-12 rounded-xl" />
            <div className="space-y-2">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-3 w-32" />
            </div>
          </div>
        )}
        {bot ? (
          <div className="flex items-center gap-5 text-xs text-fg-3">
            <span className="inline-flex items-center gap-1.5">
              <Hash className="h-3.5 w-3.5" /> <b className="font-medium text-fg tabular-nums">{bot.channels.length}</b> canais
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" /> <b className="font-medium text-fg tabular-nums">{bot.memberships}</b> membros
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5" /> <b className="font-medium text-fg tabular-nums">{bot.plans.length}</b> planos ativos
            </span>
          </div>
        ) : null}
      </div>

      {/* abas */}
      <div role="tablist" className="mb-6 flex gap-1 border-b border-line">
        {ABAS.map((a) => {
          const on = a.id === aba;
          const Icon = a.icon;
          return (
            <button
              key={a.id}
              role="tab"
              aria-selected={on}
              type="button"
              onClick={() => irPara(a.id)}
              className={`relative -mb-px inline-flex h-10 items-center gap-2 px-3 text-sm transition-colors ${
                on ? "text-fg" : "text-fg-3 hover:text-fg-2"
              }`}
            >
              <Icon className={`h-4 w-4 ${on ? "text-accent" : ""}`} strokeWidth={1.75} />
              {a.label}
              {on ? <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
            </button>
          );
        })}
      </div>

      {aba === "fluxo" ? <FlowStepsEditor key={id} botId={id} onChanged={() => void carregar()} /> : null}

      {aba === "recuperacao" && bot ? (
        <PixRecoveryEditor
          key={id}
          botId={id}
          botName={bot.name}
          otherBots={outros.map((b) => ({ id: b.id, name: b.name }))}
        />
      ) : null}

      {aba === "config" && bot ? <Configuracoes bot={bot} onChanged={carregar} onVault={carregar} /> : null}
    </div>
  );
}

function Configuracoes({ bot, onChanged, onVault }: { bot: BotDetail; onChanged: () => Promise<void>; onVault: () => Promise<void> }) {
  const router = useRouter();
  const start = useStartMessage(bot.id, bot, onChanged);
  const [midias, setMidias] = useState<MidiaItem[] | null>(null);
  const [planos, setPlanos] = useState<PlanoBotao[]>(bot.plans);
  const [etapas, setEtapas] = useState<EtapaBotao[]>([]);
  const nome = `@${bot.username || bot.name}`;
  const foto = usePhotoPicker({
    endpoint: `/api/bots/${bot.id}/photo`,
    confirmText: `Vai para o perfil do ${nome} no Telegram.`,
    onDone: (m, ok) => {
      if (!ok) return void toast.error(m);
      toast.success(m);
      fotoDoBotMudou(bot.id);
    },
  });

  useEffect(() => {
    let vivo = true;
    // mesma consulta do Fluxo: mídias prontas, planos e etapas
    fetch(`/api/bots/${bot.id}/flow-steps`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { midias: MidiaItem[]; plans: PlanoBotao[]; steps: Parameters<typeof etapasParaBotao>[0] }) => {
        if (!vivo) return;
        setMidias(d.midias);
        setPlanos(d.plans);
        setEtapas(etapasParaBotao(d.steps));
      })
      .catch(() => {
        if (!vivo) return;
        setMidias([]);
        toast.error("Não deu para carregar as mídias do cofre");
      });
    return () => {
      vivo = false;
    };
  }, [bot.id]);

  async function patch(body: Record<string, unknown>, ok: string) {
    const r = await fetch(`/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      toast.error(d.error || "Não deu para salvar");
      return false;
    }
    toast.success(ok);
    await onChanged();
    return true;
  }

  async function renomear() {
    const novo = await pedirTexto({
      titulo: "Trocar nome no Telegram",
      descricao: `Novo nome de ${nome}. Aparece no topo da conversa.`,
      rotulo: "Nome",
      valor: bot.name,
      acao: "Trocar nome",
    });
    if (!novo?.trim() || novo.trim() === bot.name) return;
    const r = await fetch(`/api/bots/${bot.id}/name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: novo.trim() }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) toast.success(`Nome trocado para “${d.name}” no Telegram`);
    else toast.error(d.error || "Falha ao trocar o nome");
    await onChanged();
  }

  async function excluir() {
    const ok = await confirmar({
      titulo: `Excluir ${nome}?`,
      descricao: "O bot sai do painel junto com o fluxo dele. Isso não pode ser desfeito.",
      acao: "Excluir bot",
      perigo: true,
    });
    if (!ok) return;
    const r = await fetch(`/api/bots/${bot.id}`, { method: "DELETE" });
    if (!r.ok) {
      toast.error("Não deu para excluir o bot");
      return;
    }
    toast.success(`${nome} excluído`);
    router.push("/bots");
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        <Card>
          <CardHeader
            title="Mensagem padrão do /start"
            description="Usada quando o fluxo não tem uma etapa “No /start” com atraso 0."
          />
          <StartMessageCampos botId={bot.id} form={start} midias={midias} planos={planos} etapas={etapas} onEnviada={(m) => setMidias((l) => [...(l ?? []).filter((x) => x.id !== m.id), m])} />
          <div className="mt-4">
            <StartMessageSalvar form={start} />
          </div>
        </Card>

        <AutoRespostaCard bot={bot} salvar={patch} />

        <SilencioCard bot={bot} salvar={patch} />

        <Card>
          <CardHeader title="Perfil no Telegram" description="Nome e foto que aparecem para quem conversa com o bot." />
          {foto.input}
          <div className="divide-y divide-line">
            <Linha titulo="Nome" valor={bot.name}>
              <Button size="sm" variant="secondary" onClick={renomear}>
                Trocar nome
              </Button>
            </Linha>
            <Linha titulo="Foto" valor="Quadrada, JPG/PNG/WEBP">
              <Button size="sm" variant="secondary" onClick={foto.open} loading={foto.busy}>
                Trocar foto
              </Button>
            </Linha>
            <Linha titulo="Status" valor={bot.isActive ? "Respondendo normalmente" : "Pausado: não responde ninguém"}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void patch({ isActive: !bot.isActive }, bot.isActive ? "Bot pausado" : "Bot ativado")}
              >
                {bot.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {bot.isActive ? "Pausar" : "Ativar"}
              </Button>
            </Linha>
          </div>
        </Card>

        <VaultSection botId={bot.id} username={bot.username} onChanged={() => void onVault()} />

        <Card className="border-red-400/15">
          <CardHeader title="Zona de perigo" description="Excluir remove o bot e o fluxo do painel." />
          <Button size="sm" variant="danger" onClick={excluir}>
            <Trash2 className="h-3.5 w-3.5" /> Excluir bot
          </Button>
        </Card>
      </div>

      <div className="xl:sticky xl:top-6">
        <div className="mb-2 px-1 text-2xs font-medium tracking-[0.08em] text-fg-4 uppercase">Prévia do /start padrão</div>
        <StartMessagePreview botId={bot.id} form={start} midias={midias} planos={planos} botName={bot.name} />
      </div>
    </div>
  );
}

function Linha({ titulo, valor, children }: { titulo: string; valor: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-sm text-fg">{titulo}</div>
        <div className="truncate text-xs text-fg-3">{valor}</div>
      </div>
      {children}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <BotPage />
    </Suspense>
  );
}

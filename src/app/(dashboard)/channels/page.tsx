"use client";

import Link from "next/link";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { ChannelSetupGuide } from "@/components/setup-guide";
import { usePhotoPicker } from "@/components/photo-button";
import { hiddenBotLinkHtml, placeHiddenLink, retargetBotLinks } from "@/lib/tg-html";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";
import { confirmar, pedirTexto, toast } from "@/components/feedback";
import { FileDrop } from "@/components/file-drop";
import { ActionMenu, Sheet } from "@/components/overlays";
import { CalendarClock, Image as ImageIcon, Link2, Pencil, Send, Trash2 } from "lucide-react";
import { texto } from "@/lib/labels";
import { TelegramCanal, type PostPrevia } from "@/components/telegram-canal";
import type { MidiaPrevia } from "@/lib/previa-post";
import { MidiaPicker, type MidiaItem } from "@/components/midia-picker";
import {
  type BotaoUrl,
  type BotoesDoPost,
  BotoesDoPostEditor,
  BotoesUrlEditor,
  botoesDoPostDe,
  botoesParaApi,
  erroBotoes,
  limparBotoes,
} from "@/components/botoes-url-editor";

type Bot = { id: string; name: string; username: string | null };
type Channel = {
  id: string;
  title: string;
  chatId: string;
  type: string;
  inviteLink?: string | null;
  isVault?: boolean;
  /** JSON [{texto,url}] dos botões padrão */
  botoesPadraoJson?: string;
  textoBotoesAlbum?: string;
  bot: Bot & { id: string };
  _count: { memberships: number };
};

type CadenceItem = {
  key: string;
  message: string;
  mediaUrl: string;
  mediaType: string;
  scheduledAt: string;
  sendNow: boolean;
  uploadName: string;
  /** @username do bot para onde o link camuflado leva (normalmente o bot de venda) */
  linkBot: string;
  /** texto que aparece no lugar do @bot */
  linkText: string;
  /** botões do post (padrão do canal, próprios ou nenhum) */
  botoes: BotoesDoPost;
};

function botoesPadraoDe(ch: Channel | undefined): BotaoUrl[] {
  try {
    const v = JSON.parse(ch?.botoesPadraoJson || "[]");
    return Array.isArray(v) ? (v as BotaoUrl[]) : [];
  } catch {
    return [];
  }
}

function newCadenceItem(partial?: Partial<CadenceItem>): CadenceItem {
  return {
    key: crypto.randomUUID(),
    message: "",
    mediaUrl: "",
    mediaType: "photo",
    scheduledAt: "",
    sendNow: false,
    uploadName: "",
    linkBot: "",
    linkText: "",
    botoes: { modo: "padrao", lista: [] },
    ...partial,
  };
}

type PostRow = {
  id: string;
  message: string;
  status: string;
  mediaType: string;
  scheduledAt: string | null;
  sentAt: string | null;
  error?: string | null;
  botId: string;
  channelId: string;
  channel?: { id: string; title: string };
  mediaUrl?: string | null;
  midias?: PostMedia[];
  podeApagarNoCanal?: boolean;
  /** enviado, com uma mídia só: dá para trocar no próprio canal */
  podeTrocarMidia?: boolean;
  /** enviado e com o id da mensagem guardado: dá para mudar a legenda no próprio canal */
  podeEditarNoCanal?: boolean;
  /** enviado antes de o painel guardar o id da mensagem: a edição pede o link do post */
  precisaDoLink?: boolean;
  /** botões próprios (null = usa os padrão do canal) */
  botoes?: BotaoUrl[] | null;
  /** botões que aparecem de fato */
  botoesQueSaem?: BotaoUrl[];
};

type PostMedia = {
  id: string;
  nomeArquivo: string;
  pasta: string;
  tipo: string;
  duracaoSeg?: number | null;
  parte?: number | null;
  partes?: number | null;
  status?: string;
};

function fmtDur(s?: number | null) {
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Mídias do post no formato da prévia do Telegram. */
function midiasDoPost(p: PostRow): MidiaPrevia[] {
  if (p.midias?.length) {
    return p.midias.map((m) =>
      m.tipo === "none"
        ? { tipo: "indisponivel", nome: "Apagada da Biblioteca: sem prévia aqui" }
        : { id: m.id, tipo: m.tipo as MidiaPrevia["tipo"], nome: m.nomeArquivo },
    );
  }
  if (!p.mediaUrl || p.mediaType === "none") return [];
  if (/^https?:\/\//i.test(p.mediaUrl)) return [midiaDeLink(p.mediaUrl, p.mediaType)];
  // post reprogramado pelo MCP: a mídia foi recuperada do canal e só existe no Telegram (file_id)
  return [{ tipo: "indisponivel", nome: "Mídia recuperada do canal: sai igual ao post original, sem prévia aqui" }];
}

function midiaDeLink(url: string, tipo: string, nome?: string): MidiaPrevia {
  return {
    url,
    tipo: tipo === "video" || tipo === "document" ? tipo : "photo",
    nome: nome || url.split("/").pop()?.split("?")[0] || url,
  };
}

function previaDoPost(p: PostRow, canal: Channel | undefined): PostPrevia {
  const at = p.sentAt || p.scheduledAt;
  const fuso = { timeZone: "America/Sao_Paulo" } as const;
  return {
    key: p.id,
    texto: p.message,
    midias: midiasDoPost(p),
    botoes: p.botoesQueSaem ?? [],
    textoBotoesAlbum: canal?.textoBotoesAlbum,
    botUsername: canal?.bot.username,
    hora: at ? new Date(at).toLocaleTimeString("pt-BR", { ...fuso, hour: "2-digit", minute: "2-digit" }) : undefined,
    dia: at ? new Date(at).toLocaleDateString("pt-BR", { ...fuso, day: "numeric", month: "long" }) : "Sem data",
  };
}

/** Nomes dos arquivos + o post como no Telegram, sob demanda (só baixa quando clica, para não puxar 70 vídeos de uma vez). */
function PostPreview({ p, canal }: { p: PostRow; canal: Channel | undefined }) {
  const [open, setOpen] = useState(false);
  const midias = p.midias || [];
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
        {midias.map((m) => (
          <span key={m.id} className="min-w-0 truncate" title={[m.pasta, m.nomeArquivo].filter(Boolean).join(" / ")}>
            {m.tipo === "video" ? "🎬" : m.tipo === "photo" ? "🖼" : "📄"} {m.pasta ? <span className="text-fg-3/70">{m.pasta} / </span> : null}
            <span className="text-fg-2">{m.nomeArquivo}</span>
            {m.partes && m.partes > 1 ? ` (parte ${m.parte}/${m.partes})` : ""}
            {m.duracaoSeg ? ` · ${fmtDur(m.duracaoSeg)}` : ""}
          </span>
        ))}
        <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => setOpen((v) => !v)}>
          {open ? "Esconder prévia" : "Ver como no Telegram"}
        </button>
      </div>
      {open ? <TelegramCanal canalId={p.channelId} titulo={p.channel?.title || "Canal"} posts={[previaDoPost(p, canal)]} /> : null}
    </div>
  );
}

export default function ChannelsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [botId, setBotId] = useState("");
  const [chatId, setChatId] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState("");
  const [cadenceChannelId, setCadenceChannelId] = useState("");
  const [cadenceItems, setCadenceItems] = useState<CadenceItem[]>([
    newCadenceItem({ sendNow: true }),
  ]);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [savingCadence, setSavingCadence] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    title: "",
    inviteLink: "",
    chatId: "",
    botoesPadrao: [] as BotaoUrl[],
    textoBotoesAlbum: "👇",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const cadenceRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const [posts, setPosts] = useState<PostRow[]>([]);

  function patchCadenceItem(key: string, patch: Partial<CadenceItem>) {
    setCadenceItems((items) => items.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  /** Bot padrão do link: o do canal selecionado, se tiver @username. */
  function defaultLinkBot() {
    const ch = channels.find((c) => c.id === cadenceChannelId);
    return ch?.bot.username || bots.find((b) => b.username)?.username || "";
  }

  /**
   * Link camuflado: sem seleção, vai no final do texto numa linha própria. Se houver texto
   * selecionado, ele vira o texto do link (ex.: selecione "Minha Rosinha 🔥" e clique).
   */
  function insertHiddenLink(item: CadenceItem) {
    const username = item.linkBot || defaultLinkBot();
    if (!username) {
      setMsg("Nenhum bot com @username — conecte um bot primeiro");
      return;
    }
    const box = messageRefs.current[item.key];
    const start = box?.selectionStart ?? item.message.length;
    const end = box?.selectionEnd ?? item.message.length;
    const selected = item.message.slice(start, end).trim();
    const html = hiddenBotLinkHtml(username, selected || item.linkText || "Clique aqui 🔥");
    const placed = placeHiddenLink(item.message, html, selected ? { start, end } : undefined);
    patchCadenceItem(item.key, { message: placed.message });
    requestAnimationFrame(() => {
      const el = messageRefs.current[item.key];
      if (!el) return;
      el.focus();
      el.setSelectionRange(placed.cursor, placed.cursor);
    });
  }

  async function uploadMedia(file: File, itemKey: string) {
    setUploadingKey(itemKey);
    setMsg("");
    try {
      const mime = file.type || "application/octet-stream";
      const signRes = await fetch("/api/uploads/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, mime, size: file.size }),
      });
      const sign = await signRes.json();
      if (!signRes.ok) {
        setMsg(sign.error || "Falha ao preparar upload");
        return;
      }

      const supabase = createSupabaseBrowser();
      const { error: upErr } = await supabase.storage
        .from("previas-media")
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: mime, upsert: false });
      if (upErr) {
        setMsg(upErr.message || "Falha ao enviar arquivo");
        return;
      }

      patchCadenceItem(itemKey, {
        uploadName: file.name,
        mediaUrl: sign.url,
        mediaType: sign.mediaType || "photo",
      });
    } catch {
      setMsg("Falha no upload da mídia");
    } finally {
      setUploadingKey(null);
    }
  }

  async function load() {
    const [b, c, p] = await Promise.all([
      fetch("/api/bots").then((r) => r.json()),
      fetch("/api/channels").then((r) => r.json()),
      fetch("/api/channel-posts").then((r) => r.json()),
    ]);
    setBots(b);
    setChannels(c);
    setPosts(p);
    if (!botId && b[0]) setBotId(b[0].id);
    setCadenceChannelId((prev) => {
      if (prev) return prev;
      return c.find((x: Channel) => !x.chatId.startsWith("pending:"))?.id || "";
    });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    const res = await fetch("/api/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        botId,
        chatId: chatId || undefined,
        inviteLink: inviteLink || undefined,
        title: title || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Erro");
      return;
    }
    setChatId("");
    setInviteLink("");
    setTitle("");
    setMsg(
      String(data.chatId || "").startsWith("pending:")
        ? "Canal salvo com o link. Depois envie /vincular no canal (bot admin) para gravar o Chat ID."
        : "Canal vinculado",
    );
    load();
  }

  async function invite(id: string) {
    const res = await fetch(`/api/channels/${id}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "painel", memberLimit: 1, expireHours: 24 }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Falha ao gerar invite");
      return;
    }
    await navigator.clipboard.writeText(data.inviteUrl);
    toast.success("Invite copiado", { descricao: data.inviteUrl });
  }

  async function postToChannel(id: string, title: string) {
    const message = await pedirTexto({
      titulo: `Postar em ${title}`,
      rotulo: "Mensagem (HTML do Telegram)",
      valor: `🔥 <b>Post de teste HOT Ops</b>\n\nConteúdo programado pelo painel · ${new Date().toLocaleString("pt-BR")}`,
      multilinha: true,
      acao: "Postar agora",
    });
    if (!message) return;
    const res = await fetch(`/api/channels/${id}/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || data.detail || "Falha ao postar");
      return;
    }
    toast.success(`Postado em ${title}`, { descricao: `Mensagem #${data.messageId}` });
  }

  async function remove(id: string) {
    const ch = channels.find((c) => c.id === id);
    const ok = await confirmar({
      titulo: `Remover ${ch?.title ?? "o canal"}?`,
      descricao: "O vínculo do canal com o painel é removido. O canal continua existindo no Telegram.",
      acao: "Remover vínculo",
      perigo: true,
    });
    if (!ok) return;
    await fetch(`/api/channels/${id}`, { method: "DELETE" });
    if (editingId === id) setEditingId(null);
    if (cadenceChannelId === id) setCadenceChannelId("");
    load();
  }

  function startEdit(ch: Channel) {
    setEditingId(ch.id);
    setEditForm({
      title: ch.title || "",
      inviteLink: ch.inviteLink || "",
      chatId: ch.chatId.startsWith("pending:") ? "" : ch.chatId,
      botoesPadrao: botoesPadraoDe(ch),
      textoBotoesAlbum: ch.textoBotoesAlbum || "👇",
    });
  }

  async function saveEdit(id: string) {
    const erro = erroBotoes(editForm.botoesPadrao);
    if (erro) {
      setMsg(`Botões padrão: ${erro}`);
      return;
    }
    setSavingEdit(true);
    setMsg("");
    try {
      const res = await fetch(`/api/channels/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editForm.title.trim() || undefined,
          inviteLink: editForm.inviteLink.trim() || null,
          chatId: editForm.chatId.trim() || undefined,
          botoesPadrao: limparBotoes(editForm.botoesPadrao),
          textoBotoesAlbum: editForm.textoBotoesAlbum.trim() || "👇",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || "Falha ao editar canal");
        return;
      }
      setEditingId(null);
      setMsg("Canal atualizado");
      load();
    } finally {
      setSavingEdit(false);
    }
  }

  function openCadence(ch: Channel) {
    if (ch.chatId.startsWith("pending:")) {
      setMsg("Finalize o vínculo (Chat ID) antes de programar prévias neste canal");
      return;
    }
    setCadenceChannelId(ch.id);
    setMsg(`Cadência pronta para: ${ch.title}`);
    requestAnimationFrame(() => {
      cadenceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  const canalDaCadencia = channels.find((c) => c.id === cadenceChannelId);

  return (
    <div>
      <PageHeader
        title="Canais"
        subtitle="Crie o canal no Telegram, coloque o bot como admin e vincule aqui"
      />
      <div className="-mt-3 mb-4">
        <Link href="/channels/insights" className="text-sm text-accent hover:underline">
          Ver insights dos canais (melhores horários, posts que mais trazem /start e vendas) →
        </Link>
      </div>

      <div className="mb-6">
        <ChannelSetupGuide />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium tracking-[-0.01em] text-white">Vincular canal</h2>
          <form onSubmit={onCreate} className="space-y-3">
            <div>
              <Label>Bot</Label>
              <Select value={botId} onChange={(e) => setBotId(e.target.value)} required>
                <option value="">Selecione</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} {b.username ? `(@${b.username})` : ""}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Link de convite (opcional)</Label>
              <Input
                value={inviteLink}
                onChange={(e) => setInviteLink(e.target.value)}
                placeholder="https://t.me/+..."
              />
            </div>
            <div>
              <Label>Chat ID (opcional se já tiver o link)</Label>
              <Input
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                placeholder="-1001234567890"
              />
            </div>
            <div>
              <Label>Título (opcional)</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="previas - teste"
              />
            </div>
            {msg ? <p className="text-sm text-accent">{msg}</p> : null}
            <Button type="submit">Vincular</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {channels.map((ch) => {
            const pending = ch.chatId.startsWith("pending:");
            const isEditing = editingId === ch.id;
            return (
              <Card key={ch.id}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-white">{ch.title}</div>
                    <div className="text-sm text-fg-3">
                      {texto("chat", ch.type)} · {pending ? "Chat ID pendente" : ch.chatId} · bot {ch.bot.name}
                    </div>
                    {ch.inviteLink ? (
                      <a
                        href={ch.inviteLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block text-xs text-accent hover:underline"
                      >
                        {ch.inviteLink}
                      </a>
                    ) : null}
                    <div className="mt-1 text-xs text-fg-3">
                      {ch._count.memberships} memberships
                      {pending ? " · envie /vincular no canal para finalizar" : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => openCadence(ch)}
                      disabled={pending}
                      title={pending ? "Finalize o Chat ID primeiro" : "Programar prévias"}
                    >
                      Cadência
                    </Button>
                    <ChannelActions
                      channel={ch}
                      pending={pending}
                      onEdit={() => startEdit(ch)}
                      onPost={() => postToChannel(ch.id, ch.title)}
                      onInvite={() => invite(ch.id)}
                      onRemove={() => remove(ch.id)}
                    />
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-4 space-y-3 border-t border-line pt-4">
                    <div>
                      <Label>Título</Label>
                      <Input
                        value={editForm.title}
                        onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Link de convite</Label>
                      <Input
                        value={editForm.inviteLink}
                        onChange={(e) => setEditForm({ ...editForm, inviteLink: e.target.value })}
                        placeholder="https://t.me/+..."
                      />
                    </div>
                    <div>
                      <Label>Chat ID</Label>
                      <Input
                        value={editForm.chatId}
                        onChange={(e) => setEditForm({ ...editForm, chatId: e.target.value })}
                        placeholder="-1001234567890"
                      />
                    </div>
                    <div>
                      <Label>Botões padrão dos posts</Label>
                      <BotoesUrlEditor
                        value={editForm.botoesPadrao}
                        onChange={(botoesPadrao) => setEditForm({ ...editForm, botoesPadrao })}
                      />
                      <p className="mt-1.5 text-2xs text-fg-3">
                        Saem em todo post deste canal sem botões próprios, inclusive os já agendados e os do lote de pasta.
                      </p>
                    </div>
                    <div>
                      <Label>Texto da mensagem com os botões depois de um álbum</Label>
                      <Input
                        value={editForm.textoBotoesAlbum}
                        maxLength={200}
                        onChange={(e) => setEditForm({ ...editForm, textoBotoesAlbum: e.target.value })}
                        placeholder="👇"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        onClick={() => void saveEdit(ch.id)}
                        disabled={savingEdit}
                      >
                        {savingEdit ? "Salvando..." : "Salvar"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditingId(null)}
                        disabled={savingEdit}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Card>
            );
          })}
          {channels.length === 0 ? (
            <Card>
              <p className="text-sm text-fg-3">Nenhum canal vinculado.</p>
            </Card>
          ) : null}
        </div>
      </div>

      <div ref={cadenceRef} className="mt-8 grid gap-6 lg:grid-cols-2 scroll-mt-4 [&>*]:min-w-0">
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-medium tracking-[-0.01em] text-white">Cadência de prévias</h2>
              <p className="text-xs text-fg-3">
                Clique em <span className="text-fg-2">Cadência</span> no canal ou selecione abaixo.
                Monte várias mensagens com data/hora (São Paulo).
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCadenceItems((items) => [...items, newCadenceItem()])}
            >
              + Mensagem
            </Button>
          </div>

          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (uploadingKey || savingCadence) return;
              const ch = channels.find((c) => c.id === cadenceChannelId);
              if (!ch) {
                setMsg("Selecione um canal vinculado");
                return;
              }
              for (const item of cadenceItems) {
                if (!item.message && !item.mediaUrl) {
                  setMsg("Cada mensagem precisa de texto ou mídia");
                  return;
                }
                if (!item.sendNow && !item.scheduledAt) {
                  setMsg("Defina data/hora ou marque Enviar agora em cada mensagem");
                  return;
                }
                const erroB = item.botoes.modo === "proprios" ? erroBotoes(item.botoes.lista) : null;
                if (erroB) {
                  setMsg(`Botões: ${erroB}`);
                  return;
                }
              }

              setSavingCadence(true);
              setMsg("");
              try {
                const res = await fetch("/api/channel-posts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    botId: ch.bot.id,
                    channelId: cadenceChannelId,
                    posts: cadenceItems.map((item) => ({
                      message: item.message,
                      mediaUrl: item.mediaUrl || null,
                      mediaType: item.mediaUrl ? item.mediaType : "none",
                      scheduledAt: item.sendNow ? null : item.scheduledAt,
                      sendNow: item.sendNow,
                      botoes: botoesParaApi(item.botoes),
                    })),
                  }),
                });
                const data = await res.json();
                if (!res.ok) {
                  setMsg(data.error || data.detail || "Erro ao agendar/postar");
                  return;
                }
                const parts = [
                  data.sentNow ? `${data.sentNow} enviada(s)` : null,
                  data.scheduled ? `${data.scheduled} agendada(s)` : null,
                  data.failed ? `${data.failed} com falha` : null,
                ].filter(Boolean);
                setMsg(`Cadência salva · ${parts.join(" · ") || `${data.count} post(s)`}`);
                setCadenceItems([newCadenceItem({ sendNow: true })]);
                load();
              } finally {
                setSavingCadence(false);
              }
            }}
          >
            <div>
              <Label>Canal</Label>
              <Select
                value={cadenceChannelId}
                onChange={(e) => setCadenceChannelId(e.target.value)}
                required
              >
                <option value="">Selecione</option>
                {channels
                  .filter((c) => !c.chatId.startsWith("pending:"))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
              </Select>
            </div>

            <div className="space-y-3">
              {cadenceItems.map((item, idx) => {
                const uploading = uploadingKey === item.key;
                return (
                  <div
                    key={item.key}
                    className="space-y-3 rounded-xl border border-line bg-black/20 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium uppercase tracking-wide text-accent/90">
                        {idx + 1}. Mensagem
                      </div>
                      <button
                        type="button"
                        className="text-xs text-red-300 hover:underline disabled:opacity-40"
                        disabled={cadenceItems.length <= 1}
                        onClick={() =>
                          setCadenceItems((items) => items.filter((it) => it.key !== item.key))
                        }
                      >
                        Remover
                      </button>
                    </div>

                    <div>
                      <Label>Texto / legenda (HTML ok)</Label>
                      <EmojiTextArea
                        ref={(el) => {
                          messageRefs.current[item.key] = el;
                        }}
                        rows={5}
                        value={item.message}
                        onChange={(e) => patchCadenceItem(item.key, { message: e.target.value })}
                        placeholder={"Amor, você ainda não assinou meu exclusivo? 🥺❤️\n\n👇 ASSINE AGORA E GARANTA SEU PRESENTINHO!"}
                      />

                      <div className="mt-2 space-y-2 rounded-lg border border-line bg-black/30 p-2">
                        <div className="text-2xs font-medium uppercase tracking-wide text-fg-3">
                          🔗 Link camuflado (sem @bot)
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Select
                            value={item.linkBot || defaultLinkBot()}
                            onChange={(e) => patchCadenceItem(item.key, { linkBot: e.target.value })}
                            title="Bot que abre quando a pessoa clica"
                          >
                            {bots
                              .filter((b) => b.username)
                              .map((b) => (
                                <option key={b.id} value={b.username || ""}>
                                  Abre @{b.username} ({b.name})
                                </option>
                              ))}
                          </Select>
                          <Input
                            value={item.linkText}
                            onChange={(e) => patchCadenceItem(item.key, { linkText: e.target.value })}
                            placeholder="Texto do link (ex.: Minha Rosinha ta pegando fogo 🔥✨)"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            className="rounded-md bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/25"
                            onClick={() => insertHiddenLink(item)}
                          >
                            Inserir link camuflado
                          </button>
                          <span className="text-2xs text-fg-3">
                            O link vai no final, numa linha própria. Ou selecione um trecho do texto e clique — ele vira o link.
                          </span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <Label>Upload de imagem / vídeo</Label>
                      <FileDrop
                        compact
                        hint="imagem, vídeo ou PDF · até 50MB"
                        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,application/pdf"
                        disabled={Boolean(uploadingKey)}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploadMedia(file, item.key);
                          e.target.value = "";
                        }}
                      />
                      <p className="mt-1 text-xs text-fg-3">
                        JPG, PNG, WEBP, GIF, MP4 ou WEBM · até 50MB
                      </p>
                      {uploading ? (
                        <p className="mt-2 text-sm text-accent">Enviando mídia...</p>
                      ) : null}
                      {item.mediaUrl ? (
                        <div className="mt-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs text-fg-3">
                            <span className="truncate">{item.uploadName || item.mediaUrl}</span>
                            <button
                              type="button"
                              className="shrink-0 text-red-300 hover:underline"
                              onClick={() =>
                                patchCadenceItem(item.key, { mediaUrl: "", uploadName: "" })
                              }
                            >
                              Remover mídia
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <Label>Ou cole uma URL (opcional)</Label>
                      <Input
                        value={item.mediaUrl}
                        onChange={(e) =>
                          patchCadenceItem(item.key, {
                            mediaUrl: e.target.value,
                            uploadName: "",
                          })
                        }
                        placeholder="https://..."
                      />
                    </div>

                    <div>
                      <Label>Tipo de mídia</Label>
                      <Select
                        value={item.mediaType}
                        onChange={(e) =>
                          patchCadenceItem(item.key, { mediaType: e.target.value })
                        }
                      >
                        <option value="photo">Foto</option>
                        <option value="video">Vídeo</option>
                        <option value="document">Documento</option>
                      </Select>
                    </div>

                    <div className="rounded-lg border border-line bg-field p-3 space-y-2">
                      <Label>Botões</Label>
                      <BotoesDoPostEditor
                        value={item.botoes}
                        onChange={(botoes) => patchCadenceItem(item.key, { botoes })}
                        padraoDoCanal={botoesPadraoDe(canalDaCadencia)}
                      />
                    </div>

                    <div className="rounded-lg border border-line bg-field p-3 space-y-3">
                      <Label>Quando enviar</Label>
                      <label className="flex items-center gap-2 text-sm text-fg-2">
                        <input
                          type="checkbox"
                          checked={item.sendNow}
                          onChange={(e) =>
                            patchCadenceItem(item.key, { sendNow: e.target.checked })
                          }
                        />
                        Enviar agora
                      </label>
                      {!item.sendNow ? (
                        <div>
                          <Label>Dia e hora (São Paulo)</Label>
                          <Input
                            type="datetime-local"
                            value={item.scheduledAt}
                            onChange={(e) =>
                              patchCadenceItem(item.key, { scheduledAt: e.target.value })
                            }
                            required={!item.sendNow}
                          />
                          <p className="mt-1 text-2xs text-fg-3">
                            Ex.: 05/04/2026 às 09:00 · o cron publica no horário.
                          </p>
                        </div>
                      ) : null}
                    </div>

                    {item.message.trim() || item.mediaUrl ? (
                      <div>
                        <Label>Como vai aparecer no canal</Label>
                        <TelegramCanal
                          canalId={canalDaCadencia?.id}
                          titulo={canalDaCadencia?.title || "Escolha o canal"}
                          posts={[
                            {
                              key: item.key,
                              texto: item.message,
                              midias: item.mediaUrl ? [midiaDeLink(item.mediaUrl, item.mediaType, item.uploadName)] : [],
                              botoes: item.botoes.modo === "padrao" ? botoesPadraoDe(canalDaCadencia) : (botoesParaApi(item.botoes) ?? []),
                              botUsername: canalDaCadencia?.bot.username,
                              hora: item.sendNow ? "agora" : item.scheduledAt.slice(11, 16),
                            },
                          ]}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCadenceItems((items) => [...items, newCadenceItem()])}
              >
                + Mensagem
              </Button>
              <Button type="submit" disabled={Boolean(uploadingKey) || savingCadence}>
                {uploadingKey
                  ? "Enviando mídia..."
                  : savingCadence
                    ? "Salvando..."
                    : `Agendar cadência (${cadenceItems.length})`}
              </Button>
            </div>
          </form>
        </Card>

        <PostHistory
          posts={posts}
          channels={channels}
          onChanged={() => void load()}
        />
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  sent: { label: "Enviado", cls: "bg-accent/15 text-accent" },
  scheduled: { label: "Agendado", cls: "bg-sky-400/15 text-sky-300" },
  processing: { label: "Enviando", cls: "bg-sky-400/15 text-sky-300" },
  draft: { label: "Rascunho", cls: "bg-white/10 text-fg-2" },
  failed: { label: "Falhou", cls: "bg-red-500/15 text-red-300" },
  cancelled: { label: "Cancelado", cls: "bg-white/10 text-fg-3" },
};
const MEDIA_LABEL: Record<string, string> = { none: "texto", photo: "foto", video: "vídeo", document: "arquivo", album: "álbum" };
const FILTERS = [
  { v: "todos", label: "Todos" },
  { v: "sent", label: "Enviados" },
  { v: "scheduled", label: "Agendados" },
  { v: "failed", label: "Falhas" },
  { v: "cancelled", label: "Cancelados" },
] as const;

function PostHistory({
  posts,
  channels,
  onChanged,
}: {
  posts: PostRow[];
  channels: Channel[];
  onChanged: () => void;
}) {
  const [channelId, setChannelId] = useState("todos");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["v"]>("todos");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [limit, setLimit] = useState(30);
  const [editing, setEditing] = useState<PostRow | null>(null);
  const [mudando, setMudando] = useState<PostRow | null>(null);
  const [modo, setModo] = useState<"lista" | "telegram">("lista");

  const when = (p: PostRow) => new Date(p.sentAt || p.scheduledAt || 0).getTime();
  const inChannel = posts.filter((p) => channelId === "todos" || p.channelId === channelId);
  const list = inChannel
    .filter((p) => filter === "todos" || p.status === filter)
    .sort((a, b) => when(b) - when(a));
  const shown = list.slice(0, limit);
  // no modo Telegram a conversa é de um canal só
  const canalDoChat = channelId === "todos" ? undefined : channels.find((c) => c.id === channelId);
  const tituloDoChat = canalDoChat?.title || shown[0]?.channel?.title || "Canal";
  const countBy = (st: string) => inChannel.filter((p) => st === "todos" || p.status === st).length;
  const perChannel = (id: string) => posts.filter((p) => p.channelId === id).length;

  function toggle(id: string) {
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  type Remocao = { removidos: number; resultados: { id: string; removido: boolean; apagadoNoCanal: boolean | null; aviso?: string }[] };
  async function pedirRemocao(ids: string[], soHistorico = false): Promise<Remocao | null> {
    const res = await fetch("/api/channel-posts", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, soHistorico }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) return d;
    setNote({ ok: false, text: d.error || "Falha ao apagar" });
    return null;
  }

  async function remove(ids: string[]) {
    if (!ids.length) return;
    const sent = posts.filter((p) => ids.includes(p.id) && p.status === "sent").length;
    const ok = await confirmar({
      titulo: `Apagar ${ids.length} envio(s)?`,
      descricao: sent
        ? `${sent} já foram enviados: o painel apaga no canal também. Depois de 48 h o Telegram pode recusar; aí o post continua na lista.`
        : "Os agendados não vão mais sair.",
      acao: "Apagar",
      perigo: true,
    });
    if (!ok) return;
    setBusy(true);
    setNote(null);
    try {
      const d = await pedirRemocao(ids);
      if (!d) return;
      const ficaram = d.resultados.filter((r) => !r.removido);
      const noCanal = ficaram.filter((r) => r.apagadoNoCanal === false);
      const avisos = [...new Set(ficaram.map((r) => r.aviso).filter(Boolean))].join("; ");
      setNote({
        ok: ficaram.length === 0,
        text:
          `${d.removidos} apagado(s)` + (ficaram.length ? ` · ${ficaram.length} não foram apagado(s) e continuam na lista: ${avisos}` : ""),
      });
      if (noCanal.length) {
        const tirar = await confirmar({
          titulo: `${noCanal.length} post(s) continuam no canal`,
          descricao: `${avisos}. Use a conta dona do canal. Se já apagou lá, tire da lista também.`,
          acao: "Já apaguei, tirar da lista",
        });
        if (tirar) {
          const r = await pedirRemocao(noCanal.map((x) => x.id), true);
          if (r) setNote({ ok: true, text: `${r.removidos} tirado(s) da lista` });
        }
      }
      setSelected(new Set());
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  /** Editar / Reprogramar / Apagar, iguais na lista e no modo Telegram. */
  const acoes = (p: PostRow) => (
    <>
                  {p.status === "scheduled" || p.status === "draft" ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-fg-2 hover:text-fg disabled:opacity-40"
                      disabled={busy}
                      onClick={() => setEditing(p)}
                    >
                      <Pencil className="h-3 w-3" /> Editar
                    </button>
                  ) : null}
                  {p.status === "sent" || p.status === "failed" || p.status === "cancelled" ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline disabled:opacity-40"
                      disabled={busy}
                      onClick={() => setEditing(p)}
                      title="Agenda de novo este post (mesmo texto e mídia) em outra data; o original continua no canal"
                    >
                      <CalendarClock className="h-3 w-3" /> Reprogramar
                    </button>
                  ) : null}
                  {p.podeEditarNoCanal || p.precisaDoLink ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-fg-2 hover:text-fg disabled:opacity-40"
                      disabled={busy}
                      onClick={() => setMudando(p)}
                      title="Muda este post no próprio canal, no mesmo lugar"
                    >
                      <Pencil className="h-3 w-3" /> {p.podeTrocarMidia || (p.precisaDoLink && p.mediaType !== "none") ? "Editar legenda e mídia" : "Editar legenda"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="shrink-0 text-xs text-red-300 hover:text-red-200 disabled:opacity-40"
                    disabled={busy || p.status === "processing"}
                    onClick={() => remove([p.id])}
                    title={
                      p.status === "sent"
                        ? p.podeApagarNoCanal
                          ? "Apaga no canal e da lista"
                          : "Post antigo: precisa ser apagado à mão no Telegram"
                        : "Remove e não envia mais"
                    }
                  >
                    Apagar
                  </button>
    </>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-medium text-fg-2">Histórico de envios</h3>
          <div className="flex rounded-full bg-white/10 p-0.5 text-xs">
            {(["lista", "telegram"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={modo === m}
                onClick={() => {
                  setModo(m);
                  setSelected(new Set());
                  if (m === "telegram" && channelId === "todos" && list[0]) setChannelId(list[0].channelId);
                }}
                className={`rounded-full px-2.5 py-0.5 ${modo === m ? "bg-accent text-accent-fg" : "text-fg-2 hover:text-fg"}`}
              >
                {m === "lista" ? "Lista" : "Telegram"}
              </button>
            ))}
          </div>
        </div>
        {selected.size ? (
          <Button variant="danger" onClick={() => remove([...selected])} disabled={busy}>
            {busy ? "Apagando…" : `Apagar selecionados (${selected.size})`}
          </Button>
        ) : null}
      </div>
      <Select
        value={channelId}
        onChange={(e) => {
          setChannelId(e.target.value);
          setSelected(new Set());
          setLimit(30);
        }}
      >
        {modo === "telegram" && posts.length ? null : <option value="todos">Todos os canais ({posts.length})</option>}
        {channels
          .filter((c) => perChannel(c.id) > 0)
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} ({perChannel(c.id)})
            </option>
          ))}
      </Select>
      <div className="flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button
            key={f.v}
            type="button"
            onClick={() => {
              setFilter(f.v);
              setLimit(30);
            }}
            className={`rounded-full px-2.5 py-1 text-xs ${filter === f.v ? "bg-accent text-accent-fg" : "bg-white/10 text-fg-2 hover:bg-white/15"}`}
          >
            {f.label} ({countBy(f.v)})
          </button>
        ))}
      </div>
      {modo === "lista" && shown.length > 0 ? (
        <label className="flex items-center gap-2 text-xs text-fg-3">
          <input
            type="checkbox"
            checked={shown.every((p) => selected.has(p.id))}
            onChange={(e) =>
              setSelected(e.target.checked ? new Set(shown.filter((p) => p.status !== "processing").map((p) => p.id)) : new Set())
            }
          />
          Selecionar os {shown.length} da lista
        </label>
      ) : null}
      {note ? <p className={`text-xs ${note.ok ? "text-accent" : "text-amber-300"}`}>{note.text}</p> : null}
      {modo === "telegram" && shown.length ? (
        <TelegramCanal
          canalId={canalDoChat?.id}
          titulo={tituloDoChat}
          altura="75vh"
          posts={[...shown].reverse().map((p) => {
            const st = STATUS_LABEL[p.status] || { label: p.status, cls: "bg-white/10 text-fg-2" };
            return {
              ...previaDoPost(p, canalDoChat),
              rodape: (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className={`rounded px-1.5 py-0.5 ${st.cls}`}>{st.label}</span>
                  {acoes(p)}
                </div>
              ),
            };
          })}
        />
      ) : null}
      {(modo === "lista" ? shown : []).map((p) => {
        const st = STATUS_LABEL[p.status] || { label: p.status, cls: "bg-white/10 text-fg-2" };
        const at = p.sentAt || p.scheduledAt;
        return (
          <Card key={p.id}>
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={selected.has(p.id)}
                disabled={p.status === "processing"}
                onChange={() => toggle(p.id)}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="truncate text-sm text-white">{p.channel?.title || "Canal"}</div>
                  <div className="flex shrink-0 items-center gap-3">
                    {acoes(p)}
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fg-3">
                  <span className={`rounded px-1.5 py-0.5 ${st.cls}`}>{st.label}</span>
                  <span>
                    {p.mediaType === "library"
                      ? MEDIA_LABEL[p.midias?.length === 1 ? p.midias[0].tipo : p.midias && p.midias.length > 1 ? "album" : "none"] || "biblioteca"
                      : MEDIA_LABEL[p.mediaType] || p.mediaType}
                  </span>
                  {at ? <span>· {new Date(at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span> : null}
                  {p.botoesQueSaem?.length ? (
                    <span title={p.botoesQueSaem.map((b) => b.texto).join(" · ")}>
                      · {p.botoesQueSaem.length} botão{p.botoesQueSaem.length > 1 ? "ões" : ""}
                      {p.botoes === null ? " (padrão do canal)" : ""}
                    </span>
                  ) : null}
                </div>
                <div className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-fg-2">
                  {p.message.replace(/<[^>]+>/g, "") || "(só mídia)"}
                </div>
                <PostPreview p={p} canal={channels.find((c) => c.id === p.channelId)} />
                {p.error ? <div className="mt-1 text-xs text-red-300">{p.error}</div> : null}
              </div>
            </div>
          </Card>
        );
      })}
      {mudando?.precisaDoLink ? (
        <LinkDoPostSheet
          key={`link-${mudando.id}`}
          post={mudando}
          onClose={() => setMudando(null)}
          onPronto={(podeTrocarMidia) => {
            // segue direto para a edição, sem esperar a lista recarregar
            setMudando({ ...mudando, precisaDoLink: false, podeEditarNoCanal: true, podeTrocarMidia });
            onChanged();
          }}
        />
      ) : mudando ? (
        <EditarEnviadoSheet
          key={mudando.id}
          post={mudando}
          canal={channels.find((c) => c.id === mudando.channelId)}
          onClose={() => setMudando(null)}
          onSaved={() => {
            setMudando(null);
            onChanged();
          }}
        />
      ) : null}
      <EditPostSheet
        post={editing}
        channels={channels}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          onChanged();
        }}
      />
      {list.length > shown.length ? (
        <Button variant="secondary" className="w-full" onClick={() => setLimit((n) => n + 30)}>
          Ver mais ({list.length - shown.length})
        </Button>
      ) : null}
      {list.length === 0 ? (
        <Card>
          <p className="text-sm text-fg-3">Nenhum envio aqui.</p>
        </Card>
      ) : null}
    </div>
  );
}

/** Post antigo: pede o link do post no Telegram, uma vez só, para liberar a edição. */
function LinkDoPostSheet({
  post,
  onClose,
  onPronto,
}: {
  post: PostRow;
  onClose: () => void;
  onPronto: (podeTrocarMidia: boolean) => void;
}) {
  const [link, setLink] = useState("");
  const [conferindo, setConferindo] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function conferir() {
    if (!link.trim() || conferindo) return;
    setConferindo(true);
    setErr(null);
    try {
      const r = await fetch("/api/channel-posts/vincular-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: post.id, link: link.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(d.error || "Falha ao conferir o link");
        return;
      }
      onPronto(Boolean(d.podeTrocarMidia));
    } catch {
      setErr("A conexão caiu. Tente de novo.");
    } finally {
      setConferindo(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Cole o link do post"
      description={`${post.channel?.title || "Canal"} · só na primeira vez que você edita este post`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={conferindo}>
            Cancelar
          </Button>
          <Button onClick={() => void conferir()} disabled={!link.trim() || conferindo}>
            {conferindo ? "Conferindo…" : "Continuar"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-fg-2">
          Este post saiu antes de o painel guardar o número da mensagem. Com o link, o painel acha o post no canal.
        </p>
        <div className="rounded-lg border border-line p-3 text-sm">
          <p className="text-2xs text-fg-3">
            Procure este post{post.sentAt ? `, de ${new Date(post.sentAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}:
          </p>
          <p className="mt-1 line-clamp-3 text-fg">{post.message.replace(/<[^>]+>/g, "") || "(sem texto)"}</p>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-fg-2">
          <li>Abra o canal no Telegram e ache o post.</li>
          <li>Clique nele com o botão direito (no celular, toque nele) e escolha copiar o link.</li>
          <li>Cole aqui embaixo.</li>
        </ol>
        <div className="space-y-1.5">
          <Label>Link do post</Label>
          <Input
            aria-label="Link do post"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void conferir();
            }}
            placeholder="https://t.me/c/1234567890/12"
          />
        </div>
        {err ? <p className="text-sm text-red-300">{err}</p> : null}
      </div>
    </Sheet>
  );
}

/** Link de bot no texto: <a href="https://t.me/...">texto</a>. */
const LINK_DE_BOT = /<a\s[^>]*t\.me\/[^>]*>[\s\S]*?<\/a>/i;

/** Painel lateral para mudar a legenda e/ou a foto/vídeo de um post que já está no canal. */
function EditarEnviadoSheet({
  post,
  canal,
  onClose,
  onSaved,
}: {
  post: PostRow;
  canal: Channel | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [midias, setMidias] = useState<MidiaItem[] | null>(null);
  const [nova, setNova] = useState<string | null>(null);
  const [texto, setTexto] = useState(post.message);
  const [salvando, setSalvando] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const podeTrocar = Boolean(post.podeTrocarMidia);
  useEffect(() => {
    if (!podeTrocar) return;
    let vivo = true;
    fetch(`/api/media?botId=${encodeURIComponent(post.botId)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        if (vivo) setMidias((d.itens as (MidiaItem & { status: string })[]).filter((m) => m.status === "ready"));
      })
      .catch(() => {
        if (!vivo) return;
        setMidias([]);
        setErr("Não deu para carregar a Biblioteca. Feche e abra de novo.");
      });
    return () => {
      vivo = false;
    };
  }, [post.botId, podeTrocar]);

  const escolhida = midias?.find((m) => m.id === nova);
  const mudouTexto = texto !== post.message;
  const linkAntigo = post.message.match(LINK_DE_BOT)?.[0];
  const perdeuLink = Boolean(linkAntigo && !LINK_DE_BOT.test(texto));
  const atual = previaDoPost(post, canal);

  async function salvar() {
    if (!escolhida && !mudouTexto) return;
    const ok = await confirmar({
      titulo: "Mudar o post no canal?",
      descricao: `O post muda agora em “${post.channel?.title || "canal"}”, no mesmo lugar.${mudouTexto ? " A legenda nova substitui a antiga." : ""}${escolhida ? " A mídia antiga sai do canal e fica guardada na Biblioteca." : ""}${perdeuLink ? " Atenção: a legenda nova está sem o link do bot." : ""}`,
      acao: "Mudar post",
    });
    if (!ok) return;
    setSalvando(true);
    setErr(null);
    try {
      const r = await fetch("/api/channel-posts/editar-enviado", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: post.id,
          ...(escolhida ? { midiaId: escolhida.id } : {}),
          ...(mudouTexto ? { texto } : {}),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(d.error || "Falha ao mudar o post");
        return;
      }
      toast.success("Post atualizado no canal", { descricao: d.antiga ? `Mídia antiga: ${d.antiga}.` : undefined });
      onSaved();
    } catch {
      setErr("A conexão caiu. Confira no canal se o post mudou antes de tentar de novo.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      width={920}
      title={podeTrocar ? "Editar legenda e mídia" : "Editar legenda"}
      description={`${post.channel?.title || "Canal"} · o post fica no mesmo lugar, com os mesmos botões`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button onClick={() => void salvar()} disabled={(!escolhida && !mudouTexto) || salvando}>
            {salvando ? "Salvando…" : "Salvar no canal"}
          </Button>
        </div>
      }
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Legenda (HTML ok)</Label>
            <EmojiTextArea rows={7} value={texto} onChange={(e) => setTexto(e.target.value)} />
            {perdeuLink && linkAntigo ? (
              <p className="text-xs text-amber-300">
                O link do bot saiu da legenda.{" "}
                <button type="button" className="underline" onClick={() => setTexto(placeHiddenLink(texto, linkAntigo).message)}>
                  Colocar de volta
                </button>
              </p>
            ) : linkAntigo ? (
              <p className="text-2xs text-fg-3">O trecho entre &lt;a …&gt; e &lt;/a&gt; é o link do bot: mude só o que está fora dele, ou o texto do meio.</p>
            ) : null}
          </div>
          {podeTrocar ? (
            <div className="space-y-1.5">
              <Label>Trocar a mídia (opcional)</Label>
              <MidiaPicker
                botId={post.botId}
                midias={midias}
                value={nova}
                onChange={setNova}
                onEnviada={(m) => setMidias((l) => [m, ...(l ?? [])])}
              />
              <p className="text-2xs text-fg-3">A mídia antiga sai do canal, mas fica guardada na Biblioteca do bot para usar de novo.</p>
            </div>
          ) : null}
          {err ? <p className="text-sm text-red-300">{err}</p> : null}
        </div>
        <div>
          <Label>{escolhida || mudouTexto ? "Como vai ficar no canal" : "Como está no canal"}</Label>
          <TelegramCanal
            canalId={post.channelId}
            titulo={post.channel?.title || "Canal"}
            altura="70vh"
            posts={[
              {
                ...atual,
                texto,
                midias: escolhida ? [{ id: escolhida.id, tipo: escolhida.tipo as MidiaPrevia["tipo"], nome: escolhida.nome }] : atual.midias,
              },
            ]}
          />
        </div>
      </div>
    </Sheet>
  );
}

/** Ações secundárias do card de canal, no menu ⋯. */
function ChannelActions({
  channel,
  pending,
  onEdit,
  onPost,
  onInvite,
  onRemove,
}: {
  channel: Channel;
  pending: boolean;
  onEdit: () => void;
  onPost: () => void;
  onInvite: () => void;
  onRemove: () => void;
}) {
  const foto = usePhotoPicker({
    endpoint: `/api/channels/${channel.id}/photo`,
    confirmText: `Vai para o canal “${channel.title}”.`,
    onDone: (m, ok) => (ok ? toast.success(`${channel.title}: ${m}`) : toast.error(m)),
  });
  return (
    <>
      {foto.input}
      <ActionMenu
        label={`Ações de ${channel.title}`}
        items={[
          { label: "Editar", icon: <Pencil className="h-3.5 w-3.5" />, onSelect: onEdit },
          { label: "Postar agora", icon: <Send className="h-3.5 w-3.5" />, onSelect: onPost, disabled: pending },
          { label: "Gerar invite", icon: <Link2 className="h-3.5 w-3.5" />, onSelect: onInvite, disabled: pending, hint: "copia" },
          {
            label: foto.busy ? "Enviando foto…" : "Trocar foto",
            icon: <ImageIcon className="h-3.5 w-3.5" />,
            onSelect: foto.open,
            disabled: pending || foto.busy,
          },
          "separator",
          { label: "Remover vínculo", icon: <Trash2 className="h-3.5 w-3.5" />, onSelect: onRemove, danger: true },
        ]}
      />
    </>
  );
}

/** Data em ISO → "YYYY-MM-DDTHH:mm" no horário de Brasília (para o input datetime-local). */
function toSaoPauloInput(iso: string | null) {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((x) => x.type === t)?.value || "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

/** Painel lateral para editar canal, texto e horário de um post agendado. */
function EditPostSheet({
  post,
  channels,
  onClose,
  onSaved,
}: {
  post: PostRow | null;
  channels: Channel[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [channelId, setChannelId] = useState("");
  const [message, setMessage] = useState("");
  const [when, setWhen] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  /** bot do link camuflado ("" = o bot do canal escolhido) */
  const [linkBot, setLinkBot] = useState("");
  const [linkText, setLinkText] = useState("Clique aqui 🔥");
  const [botoes, setBotoes] = useState<BotoesDoPost>({ modo: "padrao", lista: [] });

  // post que já saiu (ou falhou/foi cancelado): cria uma cópia agendada em vez de editar
  const reprogramar = Boolean(post && post.status !== "scheduled" && post.status !== "draft");

  // carrega os valores do post ao abrir (sem efeito: compara o id durante a renderização)
  if (post && post.id !== loadedId) {
    setLoadedId(post.id);
    setChannelId(post.channelId);
    setMessage(post.message);
    setWhen(reprogramar ? "" : toSaoPauloInput(post.scheduledAt));
    setErr(null);
    setLinkBot("");
    setBotoes(botoesDoPostDe(post.botoes));
  }
  if (!post && loadedId) setLoadedId(null);

  // mídia da biblioteca só funciona no bot que a importou; ao reprogramar o servidor copia
  // a mídia para o bot do canal novo (menos álbum)
  const midiaPorLink = Boolean(post?.mediaUrl && /^https?:\/\//i.test(post.mediaUrl));
  const ehAlbum = (post?.midias?.length ?? 0) > 1 || post?.mediaType === "album";
  const temMidiaTelegram = Boolean(post) && post!.mediaType !== "none" && !midiaPorLink;
  const usaBiblioteca = reprogramar ? temMidiaTelegram && ehAlbum : Boolean(post?.midias?.length);
  const destinos = post
    ? channels.filter(
        (c) =>
          c.id !== post.channelId &&
          !c.chatId.startsWith("pending:") &&
          !c.isVault &&
          (!usaBiblioteca || c.bot.id === post.botId),
      )
    : [];
  const canalAtual = channels.find((c) => c.id === post?.channelId);
  const canalNovo = destinos.find((c) => c.id === channelId);
  const trocaDeBot = Boolean(post && canalNovo && canalNovo.bot.id !== post.botId);
  const botsComUsername = [
    ...new Map(channels.filter((c) => c.bot.username).map((c) => [c.bot.id, c.bot])).values(),
  ];
  const canalDestino = canalNovo || canalAtual;
  const botDoCanal = canalDestino?.bot.username || "";
  const botDoLink = linkBot || botDoCanal;

  /** Troca os links de bot do texto para o bot escolhido; sem link no texto, coloca um novo no final. */
  function gerarLink() {
    if (!botDoLink) {
      setErr("Nenhum bot com @username para o link");
      return;
    }
    const r = retargetBotLinks(message, botDoLink);
    if (r.trocados) {
      setMessage(r.message);
      toast.success(`${r.trocados} link(s) agora levam ao @${botDoLink}`);
      return;
    }
    if (message.includes(`t.me/${botDoLink}`)) {
      toast.info(`Os links já levam ao @${botDoLink}`);
      return;
    }
    setMessage(placeHiddenLink(message, hiddenBotLinkHtml(botDoLink, linkText)).message);
    toast.success(`Link camuflado para @${botDoLink} colocado no final do texto`);
  }

  const botoesMudaram = JSON.stringify(botoesParaApi(botoes)) !== JSON.stringify(post?.botoes ?? null);
  const erroDosBotoes = botoes.modo === "proprios" ? erroBotoes(botoes.lista) : null;

  async function save() {
    if (!post) return;
    if (erroDosBotoes) {
      setErr(`Botões: ${erroDosBotoes}`);
      return;
    }
    if (reprogramar) return reschedule();
    setSaving(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = { id: post.id };
      if (message !== post.message) body.message = message;
      if (when && when !== toSaoPauloInput(post.scheduledAt)) body.scheduledAt = when;
      if (channelId !== post.channelId) body.channelId = channelId;
      if (botoesMudaram) body.botoes = botoesParaApi(botoes);
      if (Object.keys(body).length === 1) {
        onClose();
        return;
      }
      const r = await fetch("/api/channel-posts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(d.error || "Falha ao salvar");
        return;
      }
      toast.success("Post atualizado", { descricao: canalNovo?.title || post.channel?.title });
      if (d.avisos?.length) toast.info("Mídia repetida neste canal", { descricao: d.avisos.join(" "), duracao: 9000 });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function reschedule(agora = false) {
    if (!post) return;
    if (erroDosBotoes) {
      setErr(`Botões: ${erroDosBotoes}`);
      return;
    }
    if (!agora && !when) {
      setErr("Escolha a nova data e hora ou clique em Postar agora");
      return;
    }
    const destino = channels.find((c) => c.id === channelId)?.title || post.channel?.title || "canal";
    if (agora) {
      const ok = await confirmar({
        titulo: "Postar agora?",
        descricao: `O post sai agora no canal “${destino}”, com a mesma mídia. O original continua no canal.`,
        acao: "Postar agora",
      });
      if (!ok) return;
    }
    setSaving(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = agora ? { id: post.id, sendNow: true } : { id: post.id, scheduledAt: when };
      if (message !== post.message) body.message = message;
      if (channelId !== post.channelId) body.channelId = channelId;
      if (botoesMudaram) body.botoes = botoesParaApi(botoes);
      const r = await fetch("/api/channel-posts/reprogramar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(d.error || "Falha ao reprogramar");
        // envio na hora que falhou ainda cria a cópia (com falha) no histórico
        if (d.novo) onSaved();
        return;
      }
      if (agora) {
        toast.success("Post enviado", { descricao: d.novo?.canal || destino });
        onSaved();
        return;
      }
      toast.success("Post reprogramado", {
        descricao: `${d.novo?.canal || post.channel?.title || ""} · ${new Date(d.novo?.agendadoPara || Date.now()).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`,
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      open={Boolean(post)}
      onClose={onClose}
      width={920}
      title={reprogramar ? "Reprogramar post" : "Editar post agendado"}
      description={
        post
          ? reprogramar
            ? `${post.channel?.title || "Canal"} · cria uma cópia agendada com a mesma mídia; o post original continua no canal`
            : `${post.channel?.title || "Canal"} · canal, texto, botões e horário (a mídia continua a mesma)`
          : undefined
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          {reprogramar ? (
            <Button variant="secondary" onClick={() => void reschedule(true)} disabled={saving}>
              <Send className="h-3.5 w-3.5" /> Postar agora
            </Button>
          ) : null}
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? (reprogramar ? "Agendando…" : "Salvando…") : reprogramar ? "Agendar de novo" : "Salvar"}
          </Button>
        </div>
      }
    >
      {post ? (
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_340px]">
        <div className="order-2 space-y-4 md:order-1">
          <div className="space-y-1.5">
            <Label>Canal</Label>
            <Select aria-label="Canal" value={channelId} onChange={(e) => setChannelId(e.target.value)}>
              <option value={post.channelId}>
                {post.channel?.title || "Canal atual"}
                {canalAtual ? ` · ${canalAtual.bot.name}` : ""} (atual)
              </option>
              {destinos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · {c.bot.name}
                </option>
              ))}
            </Select>
            {usaBiblioteca ? (
              <p className="text-2xs text-fg-3">
                {reprogramar ? "Álbum só pode ir para canais do mesmo bot." : "A mídia é da biblioteca: só aparecem canais do mesmo bot."}
              </p>
            ) : null}
            {trocaDeBot && reprogramar && temMidiaTelegram ? (
              <p className="text-2xs text-fg-3">
                A mídia vai ser copiada para o cofre do bot {canalNovo?.bot.name} (até 20 MB; o bot precisa ter cofre).
              </p>
            ) : null}
            {trocaDeBot ? (
              <p className="text-xs text-amber-300">
                O post vai sair pelo bot {canalNovo?.bot.name}. Os links do texto não mudam sozinhos: use “Gerar link camuflado”
                abaixo para levá-los ao @{canalNovo?.bot.username || "bot novo"}.
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label>Texto / legenda (HTML ok)</Label>
            <EmojiTextArea rows={7} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="space-y-1.5 rounded-lg border border-white/10 p-3">
            <Label>Link camuflado</Label>
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Bot do link" value={botDoLink} onChange={(e) => setLinkBot(e.target.value)} className="min-w-0 flex-1">
                {botDoLink && !botsComUsername.some((b) => b.username === botDoLink) ? (
                  <option value={botDoLink}>@{botDoLink}</option>
                ) : null}
                {botsComUsername.map((b) => (
                  <option key={b.id} value={b.username || ""}>
                    @{b.username}
                    {b.username === botDoCanal ? " (bot do canal)" : ""}
                  </option>
                ))}
              </Select>
              <Input
                aria-label="Texto do link"
                className="min-w-0 flex-1"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="Texto do link"
              />
              <Button type="button" variant="secondary" onClick={gerarLink}>
                <Link2 className="h-3.5 w-3.5" /> Gerar link camuflado
              </Button>
            </div>
            <p className="text-2xs text-fg-3">
              Troca os links de bot do texto para o bot escolhido (o texto do link não muda). Se o texto não tiver link, coloca um
              novo no final com o “Texto do link”.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>Botões</Label>
            <BotoesDoPostEditor
              value={botoes}
              onChange={setBotoes}
              padraoDoCanal={botoesPadraoDe(canalDestino)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{reprogramar ? "Nova data e hora (São Paulo)" : "Data e hora (São Paulo)"}</Label>
            <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            {reprogramar ? <p className="text-2xs text-fg-3">Ou use “Postar agora”, embaixo, para enviar na hora.</p> : null}
          </div>
          {err ? <p className="text-sm text-red-300">{err}</p> : null}
        </div>
        <div className="order-1 md:order-2">
          <div className="md:sticky md:top-0">
            <Label>Como vai aparecer no canal</Label>
            <TelegramCanal
              canalId={channelId}
              titulo={canalDestino?.title || post.channel?.title || "Canal"}
              altura="70vh"
              posts={[
                {
                  key: post.id,
                  texto: message,
                  midias: midiasDoPost(post),
                  botoes: botoes.modo === "padrao" ? botoesPadraoDe(canalDestino) : (botoesParaApi(botoes) ?? []),
                  textoBotoesAlbum: canalDestino?.textoBotoesAlbum,
                  botUsername: canalDestino?.bot.username,
                  hora: when.slice(11, 16),
                },
              ]}
            />
          </div>
        </div>
        </div>
      ) : null}
    </Sheet>
  );
}

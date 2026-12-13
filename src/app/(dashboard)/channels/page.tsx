"use client";

import Link from "next/link";
import { EmojiTextArea } from "@/components/emoji-textarea";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { ChannelSetupGuide } from "@/components/setup-guide";
import { PhotoButton } from "@/components/photo-button";
import { hiddenBotLinkHtml, placeHiddenLink, telegramHtmlPreview } from "@/lib/tg-html";
import { createClient as createSupabaseBrowser } from "@/utils/supabase/client";

type Bot = { id: string; name: string; username: string | null };
type Channel = {
  id: string;
  title: string;
  chatId: string;
  type: string;
  inviteLink?: string | null;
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
};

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
  channelId: string;
  channel?: { id: string; title: string };
  podeApagarNoCanal?: boolean;
};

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
  const [editForm, setEditForm] = useState({ title: "", inviteLink: "", chatId: "" });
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
      alert(data.error || "Falha ao gerar invite");
      return;
    }
    await navigator.clipboard.writeText(data.inviteUrl);
    alert(`Invite copiado:\n${data.inviteUrl}`);
  }

  async function postToChannel(id: string, title: string) {
    const message = window.prompt(
      `Mensagem para postar em "${title}" (HTML ok):`,
      `🔥 <b>Post de teste HOT Ops</b>\n\nConteúdo programado pelo painel · ${new Date().toLocaleString("pt-BR")}`,
    );
    if (!message) return;
    const res = await fetch(`/api/channels/${id}/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || data.detail || "Falha ao postar");
      return;
    }
    setMsg(`Postado em ${title} (msg #${data.messageId})`);
  }

  async function remove(id: string) {
    if (!confirm("Remover vínculo do canal?")) return;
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
    });
  }

  async function saveEdit(id: string) {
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

  return (
    <div>
      <PageHeader
        title="Canais"
        subtitle="Crie o canal no Telegram, coloque o bot como admin e vincule aqui"
      />
      <div className="-mt-3 mb-4">
        <Link href="/channels/insights" className="text-sm text-[#9dff14] hover:underline">
          Ver insights dos canais (melhores horários, posts que mais trazem /start e vendas) →
        </Link>
      </div>

      <div className="mb-6">
        <ChannelSetupGuide />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium text-white">Vincular canal</h2>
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
            {msg ? <p className="text-sm text-[#9dff14]">{msg}</p> : null}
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
                    <div className="text-sm text-white/50">
                      {ch.type} · {pending ? "Chat ID pendente" : ch.chatId} · bot {ch.bot.name}
                    </div>
                    {ch.inviteLink ? (
                      <a
                        href={ch.inviteLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block text-xs text-[#9dff14] hover:underline"
                      >
                        {ch.inviteLink}
                      </a>
                    ) : null}
                    <div className="mt-1 text-xs text-white/40">
                      {ch._count.memberships} memberships
                      {pending ? " · envie /vincular no canal para finalizar" : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => startEdit(ch)}>
                      Editar
                    </Button>
                    <Button
                      onClick={() => openCadence(ch)}
                      disabled={pending}
                      title={pending ? "Finalize o Chat ID primeiro" : "Programar prévias"}
                    >
                      Cadência
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => postToChannel(ch.id, ch.title)}
                      disabled={pending}
                    >
                      Postar
                    </Button>
                    <Button variant="secondary" onClick={() => invite(ch.id)} disabled={pending}>
                      Invite
                    </Button>
                    {!pending ? (
                      <PhotoButton
                        endpoint={`/api/channels/${ch.id}/photo`}
                        label="Foto"
                        confirmText={`Usar esta foto no canal “${ch.title}”?`}
                        onDone={(m) => setMsg(`${ch.title}: ${m}`)}
                      />
                    ) : null}
                    <Button variant="danger" onClick={() => remove(ch.id)}>
                      Remover
                    </Button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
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
              <p className="text-sm text-white/50">Nenhum canal vinculado.</p>
            </Card>
          ) : null}
        </div>
      </div>

      <div ref={cadenceRef} className="mt-8 grid gap-6 lg:grid-cols-2 scroll-mt-4">
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-medium text-white">Cadência de prévias</h2>
              <p className="text-xs text-white/45">
                Clique em <span className="text-white/70">Cadência</span> no canal ou selecione abaixo.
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
                    className="space-y-3 rounded-xl border border-white/10 bg-black/20 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium uppercase tracking-wide text-[#9dff14]/90">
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

                      <div className="mt-2 space-y-2 rounded-lg border border-white/10 bg-black/30 p-2">
                        <div className="text-[11px] font-medium uppercase tracking-wide text-white/50">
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
                            className="rounded-md bg-[#9dff14]/15 px-2.5 py-1 text-xs font-medium text-[#9dff14] hover:bg-[#9dff14]/25"
                            onClick={() => insertHiddenLink(item)}
                          >
                            Inserir link camuflado
                          </button>
                          <span className="text-[11px] text-white/40">
                            O link vai no final, numa linha própria. Ou selecione um trecho do texto e clique — ele vira o link.
                          </span>
                        </div>
                      </div>

                      {item.message.trim() ? (
                        <div className="mt-2">
                          <div className="mb-1 text-[11px] uppercase tracking-wide text-white/40">
                            Como vai aparecer no canal
                          </div>
                          <div
                            className="rounded-xl rounded-bl-sm bg-white px-3 py-2 text-sm leading-relaxed text-[#0b1220]"
                            dangerouslySetInnerHTML={{ __html: telegramHtmlPreview(item.message) }}
                          />
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <Label>Upload de imagem / vídeo</Label>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,application/pdf"
                        disabled={Boolean(uploadingKey)}
                        className="block w-full cursor-pointer rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/80 file:mr-3 file:rounded-md file:border-0 file:bg-[#9dff14] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-black hover:file:bg-[#b8ff4d]"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploadMedia(file, item.key);
                          e.target.value = "";
                        }}
                      />
                      <p className="mt-1 text-xs text-white/40">
                        JPG, PNG, WEBP, GIF, MP4 ou WEBM · até 50MB
                      </p>
                      {uploading ? (
                        <p className="mt-2 text-sm text-[#9dff14]">Enviando mídia...</p>
                      ) : null}
                      {item.mediaUrl ? (
                        <div className="mt-3 space-y-2">
                          {item.mediaType === "photo" ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.mediaUrl}
                              alt="Prévia"
                              className="max-h-40 rounded-lg border border-white/10 object-contain"
                            />
                          ) : item.mediaType === "video" ? (
                            <video
                              src={item.mediaUrl}
                              controls
                              className="max-h-40 w-full rounded-lg border border-white/10"
                            />
                          ) : null}
                          <div className="flex items-center justify-between gap-2 text-xs text-white/50">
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

                    <div className="rounded-lg border border-white/10 bg-[#0b1220] p-3 space-y-3">
                      <Label>Quando enviar</Label>
                      <label className="flex items-center gap-2 text-sm text-white/70">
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
                          <p className="mt-1 text-[11px] text-white/40">
                            Ex.: 05/04/2026 às 09:00 · o cron publica no horário.
                          </p>
                        </div>
                      ) : null}
                    </div>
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
          channels={channels.map((c) => ({ id: c.id, title: c.title }))}
          onChanged={() => void load()}
        />
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  sent: { label: "Enviado", cls: "bg-[#9dff14]/15 text-[#9dff14]" },
  scheduled: { label: "Agendado", cls: "bg-sky-400/15 text-sky-300" },
  processing: { label: "Enviando", cls: "bg-sky-400/15 text-sky-300" },
  draft: { label: "Rascunho", cls: "bg-white/10 text-white/60" },
  failed: { label: "Falhou", cls: "bg-red-500/15 text-red-300" },
  cancelled: { label: "Cancelado", cls: "bg-white/10 text-white/50" },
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
  channels: Array<{ id: string; title: string }>;
  onChanged: () => void;
}) {
  const [channelId, setChannelId] = useState("todos");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["v"]>("todos");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [limit, setLimit] = useState(30);

  const when = (p: PostRow) => new Date(p.sentAt || p.scheduledAt || 0).getTime();
  const inChannel = posts.filter((p) => channelId === "todos" || p.channelId === channelId);
  const list = inChannel
    .filter((p) => filter === "todos" || p.status === filter)
    .sort((a, b) => when(b) - when(a));
  const shown = list.slice(0, limit);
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

  async function remove(ids: string[]) {
    if (!ids.length) return;
    const sent = posts.filter((p) => ids.includes(p.id) && p.status === "sent").length;
    const ok = window.confirm(
      `Apagar ${ids.length} envio(s)?` +
        (sent
          ? `\n\n${sent} já foram enviados: o painel tenta apagar a mensagem no canal também (o Telegram só deixa até 48 h depois do envio).`
          : "\n\nOs agendados não vão mais sair."),
    );
    if (!ok) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/channel-posts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const d = await res.json();
      if (!res.ok) {
        setNote({ ok: false, text: d.error || "Falha ao apagar" });
        return;
      }
      const avisos = (d.resultados as Array<{ aviso?: string }>).map((r) => r.aviso).filter(Boolean);
      const uniq = [...new Set(avisos)];
      setNote({
        ok: uniq.length === 0,
        text:
          `${d.removidos} apagado(s) do histórico` +
          (d.apagadosNoCanal ? ` · ${d.apagadosNoCanal} apagado(s) também no canal` : "") +
          (uniq.length ? ` · ${avisos.length} não saíram do canal: ${uniq.join("; ")}` : ""),
      });
      setSelected(new Set());
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-white/70">Histórico de envios</h3>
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
        <option value="todos">Todos os canais ({posts.length})</option>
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
            className={`rounded-full px-2.5 py-1 text-xs ${filter === f.v ? "bg-[#9dff14] text-[#0b1220]" : "bg-white/10 text-white/70 hover:bg-white/15"}`}
          >
            {f.label} ({countBy(f.v)})
          </button>
        ))}
      </div>
      {shown.length > 0 ? (
        <label className="flex items-center gap-2 text-xs text-white/50">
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
      {note ? <p className={`text-xs ${note.ok ? "text-[#9dff14]" : "text-amber-300"}`}>{note.text}</p> : null}
      {shown.map((p) => {
        const st = STATUS_LABEL[p.status] || { label: p.status, cls: "bg-white/10 text-white/60" };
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
                  <button
                    type="button"
                    className="shrink-0 text-xs text-red-300 hover:text-red-200 disabled:opacity-40"
                    disabled={busy || p.status === "processing"}
                    onClick={() => remove([p.id])}
                    title={
                      p.status === "sent"
                        ? p.podeApagarNoCanal
                          ? "Apaga no canal (até 48 h) e do histórico"
                          : "Enviado antes do histórico guardar o id: some só do histórico"
                        : "Remove e não envia mais"
                    }
                  >
                    Apagar
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-white/50">
                  <span className={`rounded px-1.5 py-0.5 ${st.cls}`}>{st.label}</span>
                  <span>{MEDIA_LABEL[p.mediaType] || p.mediaType}</span>
                  {at ? <span>· {new Date(at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span> : null}
                </div>
                <div className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-white/70">
                  {p.message.replace(/<[^>]+>/g, "") || "(só mídia)"}
                </div>
                {p.error ? <div className="mt-1 text-xs text-red-300">{p.error}</div> : null}
              </div>
            </div>
          </Card>
        );
      })}
      {list.length > shown.length ? (
        <Button variant="secondary" className="w-full" onClick={() => setLimit((n) => n + 30)}>
          Ver mais ({list.length - shown.length})
        </Button>
      ) : null}
      {list.length === 0 ? (
        <Card>
          <p className="text-sm text-white/50">Nenhum envio aqui.</p>
        </Card>
      ) : null}
    </div>
  );
}

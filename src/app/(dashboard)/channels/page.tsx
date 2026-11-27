"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, Select } from "@/components/ui";
import { ChannelSetupGuide } from "@/components/setup-guide";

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

export default function ChannelsPage() {
  const [bots, setBots] = useState<Bot[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [botId, setBotId] = useState("");
  const [chatId, setChatId] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState("");
  const [postForm, setPostForm] = useState({
    channelId: "",
    message: "",
    mediaUrl: "",
    mediaType: "photo",
    scheduledAt: "",
    sendNow: true,
  });
  const [posts, setPosts] = useState<
    Array<{
      id: string;
      message: string;
      status: string;
      mediaType: string;
      scheduledAt: string | null;
      channel?: { title: string };
    }>
  >([]);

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
    setPostForm((f) => ({
      ...f,
      channelId: f.channelId || c.find((x: Channel) => !x.chatId.startsWith("pending:"))?.id || "",
    }));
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
    load();
  }

  return (
    <div>
      <PageHeader
        title="Canais"
        subtitle="Crie o canal no Telegram, coloque o bot como admin e vincule aqui"
      />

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
                    <Button variant="danger" onClick={() => remove(ch.id)}>
                      Remover
                    </Button>
                  </div>
                </div>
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

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 text-lg font-medium text-white">Prévias programadas</h2>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const ch = channels.find((c) => c.id === postForm.channelId);
              if (!ch) return;
              const res = await fetch("/api/channel-posts", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  botId: ch.bot.id,
                  channelId: postForm.channelId,
                  message: postForm.message,
                  mediaUrl: postForm.mediaUrl || null,
                  mediaType: postForm.mediaUrl ? postForm.mediaType : "none",
                  scheduledAt: postForm.sendNow ? null : postForm.scheduledAt,
                  sendNow: postForm.sendNow,
                }),
              });
              const data = await res.json();
              if (!res.ok) {
                setMsg(data.error || data.detail || "Erro ao agendar/postar");
                return;
              }
              setMsg(postForm.sendNow ? "Prévia publicada no canal" : "Prévia agendada");
              setPostForm((f) => ({ ...f, message: "", mediaUrl: "" }));
              load();
            }}
          >
            <div>
              <Label>Canal</Label>
              <Select
                value={postForm.channelId}
                onChange={(e) => setPostForm({ ...postForm, channelId: e.target.value })}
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
            <div>
              <Label>Texto / legenda</Label>
              <Input
                value={postForm.message}
                onChange={(e) => setPostForm({ ...postForm, message: e.target.value })}
                placeholder="🔥 Novidade de hoje..."
              />
            </div>
            <div>
              <Label>URL da mídia (foto/vídeo/arquivo)</Label>
              <Input
                value={postForm.mediaUrl}
                onChange={(e) => setPostForm({ ...postForm, mediaUrl: e.target.value })}
                placeholder="https://..."
              />
            </div>
            <div>
              <Label>Tipo de mídia</Label>
              <Select
                value={postForm.mediaType}
                onChange={(e) => setPostForm({ ...postForm, mediaType: e.target.value })}
              >
                <option value="photo">Foto</option>
                <option value="video">Vídeo</option>
                <option value="document">Documento</option>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input
                type="checkbox"
                checked={postForm.sendNow}
                onChange={(e) => setPostForm({ ...postForm, sendNow: e.target.checked })}
              />
              Enviar agora
            </label>
            {!postForm.sendNow ? (
              <div>
                <Label>Agendar para</Label>
                <Input
                  type="datetime-local"
                  value={postForm.scheduledAt}
                  onChange={(e) => setPostForm({ ...postForm, scheduledAt: e.target.value })}
                  required
                />
              </div>
            ) : null}
            <Button type="submit">{postForm.sendNow ? "Publicar prévia" : "Agendar prévia"}</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {posts.slice(0, 8).map((p) => (
            <Card key={p.id}>
              <div className="text-sm text-white">{p.channel?.title || "Canal"}</div>
              <div className="mt-1 text-xs text-white/50">
                {p.status} · {p.mediaType}
                {p.scheduledAt ? ` · ${new Date(p.scheduledAt).toLocaleString("pt-BR")}` : ""}
              </div>
              <div className="mt-2 text-sm text-white/70 line-clamp-2">{p.message || "(só mídia)"}</div>
            </Card>
          ))}
          {posts.length === 0 ? (
            <Card>
              <p className="text-sm text-white/50">Nenhuma prévia ainda.</p>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

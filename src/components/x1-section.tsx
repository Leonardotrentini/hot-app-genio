"use client";

import { FormEvent, useState } from "react";
import { Badge, Button, Card, CardHeader, Input, Label, Select } from "@/components/ui";
import { confirmar, pedirTexto, toast } from "@/components/feedback";

export type ContaX1 = {
  id: string;
  nome: string;
  username: string;
  botId: string;
  mensagem: string;
  conectada: boolean;
  conversas: number;
};
type Venda = { id: string; valorCents: number; status: string };
type Conversa = {
  id: string;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  clickId: string | null;
  createdAt: string;
  vendas: Venda[];
  account: { nome: string };
};
export type DadosX1 = { contas: ContaX1[]; conversas: Conversa[]; conversas7d: number };

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "1.234,50", "49,90", "49.90" ou "50" → centavos */
export function valorParaCentavos(v: string) {
  let s = v.replace(/[^\d.,]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return s && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

const nomeDe = (c: Conversa) =>
  [c.firstName, c.lastName].filter(Boolean).join(" ") ||
  (c.username ? `@${c.username}` : c.telegramUserId.startsWith("cod:") ? `Código c_${c.clickId}` : `ID ${c.telegramUserId}`);

const VAZIA = { nome: "", username: "", botId: "", mensagem: "Oi! Vim pelo anúncio" };

export function X1Section({
  dados,
  bots,
  recarregar,
}: {
  dados: DadosX1;
  bots: { id: string; name: string; username: string | null }[];
  recarregar: () => void;
}) {
  const [form, setForm] = useState(VAZIA);
  const [cod, setCod] = useState({ accountId: "", codigo: "" });
  const [salvando, setSalvando] = useState<string | null>(null);

  /** POST/DELETE com aviso de erro. Devolve a resposta, ou null se falhou. */
  async function enviar(chave: string, url: string, body?: unknown, method = "POST") {
    setSalvando(chave);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Não deu certo. Tente de novo.");
        return null;
      }
      recarregar();
      return data;
    } catch {
      toast.error("Sem conexão com o painel. Tente de novo.");
      return null;
    } finally {
      setSalvando(null);
    }
  }

  async function criarConta(e: FormEvent) {
    e.preventDefault();
    const r = await enviar("conta", "/api/tracking/x1", form);
    if (!r) return;
    setForm(VAZIA);
    if (r.aviso) toast(r.aviso);
    else toast.success("Conta cadastrada. Agora conecte o bot a ela no Telegram.");
  }

  async function registrarCodigo(e: FormEvent) {
    e.preventDefault();
    if (!(await enviar("codigo", "/api/tracking/x1/conversas", cod))) return;
    setCod({ ...cod, codigo: "" });
    toast.success("Conversa registrada");
  }

  async function pix(c: Conversa) {
    const v = await pedirTexto({ titulo: `PIX enviado para ${nomeDe(c)}`, rotulo: "Valor em reais", placeholder: "49,90", acao: "Registrar" });
    if (v === null) return;
    const valorCents = valorParaCentavos(v);
    if (!valorCents) return void toast.error("Valor inválido");
    if (await enviar(c.id, `/api/tracking/x1/conversas/${c.id}/venda`, { valorCents })) toast.success("PIX registrado");
  }

  async function pago(v: Venda, c: Conversa) {
    const ok = await confirmar({ titulo: `${nomeDe(c)} pagou ${brl(v.valorCents)}?`, descricao: "A compra é enviada para o pixel e não dá para desfazer.", acao: "Confirmar pagamento" });
    if (ok && (await enviar(v.id, `/api/tracking/x1/vendas/${v.id}/pago`))) toast.success("Compra registrada");
  }

  async function excluir(a: ContaX1) {
    if (!(await confirmar({ titulo: `Excluir a conta "${a.nome}"?`, acao: "Excluir", perigo: true }))) return;
    await enviar(a.id, `/api/tracking/x1/${a.id}`, undefined, "DELETE");
  }

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Conta pessoal de x1 (opcional)"
            description="Só para anúncio que abre a conversa com uma conta pessoal do Telegram. Se o anúncio leva a um bot, mesmo que ele se chame x1, pule esta parte e use o destino “Bot”."
          />
          <form onSubmit={criarConta} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Nome</Label>
                <Input aria-label="Nome da conta" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Thayna x1" required />
              </div>
              <div>
                <Label>@ da conta pessoal</Label>
                <Input aria-label="@ da conta" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="@thayna" required />
              </div>
            </div>
            <div>
              <Label>Bot que vai ficar conectado</Label>
              <Select aria-label="Bot conectado" value={form.botId} onChange={(e) => setForm({ ...form, botId: e.target.value })} required>
                <option value="">Escolha…</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} {b.username ? `@${b.username}` : ""}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Mensagem que já vai escrita</Label>
              <Input aria-label="Mensagem pronta" value={form.mensagem} onChange={(e) => setForm({ ...form, mensagem: e.target.value })} maxLength={300} required />
              <p className="mt-1 text-xs text-fg-3">No fim dela entra o código do clique, por exemplo: (cód. c_ab12cd34ef56).</p>
            </div>
            <Button type="submit" loading={salvando === "conta"}>Cadastrar conta</Button>
          </form>
        </Card>

        <div className="space-y-3">
          {dados.contas.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-white">{a.nome}</div>
                  <div className="text-xs text-fg-3">@{a.username} · {a.conversas} conversas</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={a.conectada ? "success" : "warning"} dot>{a.conectada ? "Automático" : "Bot não conectado"}</Badge>
                  {a.conversas === 0 ? (
                    <Button size="sm" variant="ghost" loading={salvando === a.id} onClick={() => excluir(a)}>Excluir</Button>
                  ) : null}
                </div>
              </div>
            </Card>
          ))}
          <Card>
            <CardHeader title="Como deixar automático" />
            <ol className="list-decimal space-y-1 pl-4 text-xs text-fg-2">
              <li>No @BotFather, abra as configurações do bot e ligue o Secretary Mode (antes chamado Business Mode).</li>
              <li>Cadastre a conta aqui ao lado.</li>
              <li>No Telegram da conta, abra Configurações, procure a opção Chatbots e adicione o @ do bot.</li>
              <li>Essa conexão pede Telegram Premium na conta pessoal. Sem ele, registre cada conversa pelo código.</li>
              <li>Nessa mesma tela, deixe seus contatos pessoais de fora. O painel guarda nome e @ de quem chamar, nunca o texto.</li>
            </ol>
          </Card>
          {dados.contas.length ? (
            <Card>
              <CardHeader title="Registrar pelo código" description="Para conta sem o bot conectado: cole a mensagem que a pessoa mandou." />
              <form onSubmit={registrarCodigo} className="space-y-3">
                <Select aria-label="Conta que recebeu a mensagem" value={cod.accountId} onChange={(e) => setCod({ ...cod, accountId: e.target.value })} required>
                  <option value="">Conta…</option>
                  {dados.contas.map((a) => (
                    <option key={a.id} value={a.id}>{a.nome}</option>
                  ))}
                </Select>
                <Input aria-label="Mensagem com o código" value={cod.codigo} onChange={(e) => setCod({ ...cod, codigo: e.target.value })} placeholder="Oi! Vim pelo anúncio (cód. c_…)" required />
                <Button type="submit" variant="secondary" loading={salvando === "codigo"}>Registrar conversa</Button>
              </form>
            </Card>
          ) : null}
        </div>
      </div>

      {dados.contas.length ? (
        <Card flush>
          <div className="p-5 pb-0">
            <CardHeader title="Conversas do x1" description="Marque o PIX enviado e o pagamento para o pixel receber a venda." />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-fg-3">
                <tr>
                  <th className="px-5 py-2 font-medium">Pessoa</th>
                  <th className="px-3 py-2 font-medium">Conta</th>
                  <th className="px-3 py-2 font-medium">Início</th>
                  <th className="px-3 py-2 font-medium">Origem</th>
                  <th className="px-3 py-2 font-medium">PIX e vendas</th>
                  <th className="px-5 py-2" />
                </tr>
              </thead>
              <tbody>
                {dados.conversas.map((c) => (
                  <tr key={c.id} className="border-t border-line text-fg-2">
                    <td className="px-5 py-2">
                      {nomeDe(c)}
                      {c.username && c.firstName ? <span className="text-fg-3"> @{c.username}</span> : null}
                    </td>
                    <td className="px-3 py-2">{c.account.nome}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{new Date(c.createdAt).toLocaleString("pt-BR")}</td>
                    <td className="px-3 py-2">{c.clickId ? <Badge tone="info">anúncio</Badge> : <span className="text-fg-4">sem código</span>}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {c.vendas.map((v) =>
                          v.status === "pago" ? (
                            <Badge key={v.id} tone="success" dot>{brl(v.valorCents)} pago</Badge>
                          ) : (
                            <Button key={v.id} size="sm" variant="secondary" loading={salvando === v.id} onClick={() => pago(v, c)}>
                              {brl(v.valorCents)}: marcar pago
                            </Button>
                          ),
                        )}
                        {!c.vendas.length ? "—" : null}
                      </div>
                    </td>
                    <td className="px-5 py-2 text-right">
                      <Button size="sm" variant="secondary" loading={salvando === c.id} onClick={() => pix(c)}>PIX enviado</Button>
                    </td>
                  </tr>
                ))}
                {!dados.conversas.length ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-center text-fg-3">Nenhuma conversa ainda.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </>
  );
}

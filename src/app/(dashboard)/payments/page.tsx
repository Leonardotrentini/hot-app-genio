"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button, Card, Input, Label, PageHeader, TextArea } from "@/components/ui";

export default function PaymentsPage() {
  const [mockPayments, setMockPayments] = useState(true);
  const [publicKey, setPublicKey] = useState("");
  const [secret, setSecret] = useState("");
  const [configured, setConfigured] = useState(false);
  const [pix, setPix] = useState({
    humanizedMode: false,
    disableQr: false,
    instructionMessage: "",
    copyLabel: "",
    verifyButton: "",
    copyButton: "",
    expireMessage: "",
  });
  const [msg, setMsg] = useState("");

  useEffect(() => {
    fetch("/api/payments")
      .then((r) => r.json())
      .then((d) => {
        setConfigured(d.amplopayConfigured);
        setMockPayments(d.mockPayments);
        if (d.pix) setPix(d.pix);
      });
  }, []);

  async function saveGateway(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: "gateway",
        mockPayments,
        amplopayPublicKey: publicKey || undefined,
        amplopaySecret: secret || undefined,
        providerOrder: ["amplopay"],
      }),
    });
    const data = await res.json();
    setConfigured(data.amplopayConfigured);
    setMsg("Gateway salvo");
  }

  async function savePix(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "pix", ...pix }),
    });
    setMsg("Mensagens PIX salvas");
  }

  return (
    <div>
      <PageHeader title="Pagamentos" subtitle="AmploPay PIX + templates de mensagem" />
      {msg ? <p className="mb-4 text-sm text-[#9dff14]">{msg}</p> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2 text-lg text-white">AmploPay</h2>
          <p className="mb-4 text-sm text-white/50">
            Status: {configured ? "Chaves salvas" : "Não configurado"} ·{" "}
            {mockPayments ? "MOCK ativo (local)" : "Produção"}
          </p>
          <form onSubmit={saveGateway} className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" checked={mockPayments} onChange={(e) => setMockPayments(e.target.checked)} />
              Usar pagamentos MOCK (sem cobrança real)
            </label>
            <div>
              <Label>Public Key</Label>
              <Input value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="Chave pública" />
            </div>
            <div>
              <Label>Secret Key</Label>
              <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Chave secreta" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Salvar gateway</Button>
              <Button
                type="button"
                onClick={async () => {
                  const res = await fetch("/api/payments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ section: "verify" }),
                  });
                  const data = await res.json();
                  setMsg(data.ok ? `Credenciais OK: ${data.data?.name || "válidas"}` : `Falha: ${data.error}`);
                }}
              >
                Testar conexão
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <h2 className="mb-4 text-lg text-white">Mensagem do PIX</h2>
          <form onSubmit={savePix} className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" checked={pix.humanizedMode} onChange={(e) => setPix({ ...pix, humanizedMode: e.target.checked })} />
              Modo humanizado (só copia e cola)
            </label>
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input type="checkbox" checked={pix.disableQr} onChange={(e) => setPix({ ...pix, disableQr: e.target.checked })} />
              Desativar QR Code
            </label>
            <div>
              <Label>Instrução (use {"{plan}"} {"{value}"} {"{minutes}"})</Label>
              <TextArea rows={5} value={pix.instructionMessage} onChange={(e) => setPix({ ...pix, instructionMessage: e.target.value })} />
            </div>
            <div>
              <Label>Label cópia</Label>
              <Input value={pix.copyLabel} onChange={(e) => setPix({ ...pix, copyLabel: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Botão verificar</Label>
                <Input value={pix.verifyButton} onChange={(e) => setPix({ ...pix, verifyButton: e.target.value })} />
              </div>
              <div>
                <Label>Botão copiar</Label>
                <Input value={pix.copyButton} onChange={(e) => setPix({ ...pix, copyButton: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>Expiração</Label>
              <Input value={pix.expireMessage} onChange={(e) => setPix({ ...pix, expireMessage: e.target.value })} />
            </div>
            <Button type="submit">Salvar PIX</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

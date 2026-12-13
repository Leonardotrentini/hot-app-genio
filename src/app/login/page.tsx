"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Boxes } from "lucide-react";
import { Button, Input, Label } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Falha no login");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute top-[-20%] left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(197_242_107/0.08),transparent)]"
      />

      <div className="animate-fade-in relative w-full max-w-[360px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-fg shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_8px_30px_-6px_rgb(197_242_107/0.45)]">
            <Boxes className="h-5 w-5" strokeWidth={2.25} />
          </span>
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-white">Entrar no HOT Ops</h1>
          <p className="mt-1.5 text-sm text-white/45">Painel de bots e canais</p>
        </div>

        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-xl border border-line bg-surface p-6 shadow-[var(--shadow-card)]"
        >
          <div>
            <Label>E-mail</Label>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              autoComplete="username"
              placeholder="seu@email.com"
              required
              autoFocus
            />
          </div>
          <div>
            <Label>Senha</Label>
            <Input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              required
            />
          </div>
          {error ? (
            <p className="rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-[13px] text-red-300">{error}</p>
          ) : null}
          <Button type="submit" loading={loading} className="w-full">
            {loading ? "Entrando" : "Entrar"}
          </Button>
        </form>
      </div>
    </div>
  );
}

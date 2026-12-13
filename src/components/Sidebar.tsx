"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { MODELO_COOKIE_NAME, lerModeloCookie, salvarModeloCookie } from "@/components/modelo-cookie";

const groups = [
  {
    title: "Principal",
    links: [
      { href: "/", label: "Dashboard" },
      { href: "/modelos", label: "Modelos" },
      { href: "/relatorio", label: "Relatório" },
      { href: "/statistics", label: "Estatísticas" },
      { href: "/fluxo-insights", label: "Insights do fluxo" },
      { href: "/channels/insights", label: "Insights de canais" },
      { href: "/transactions", label: "Transações" },
      { href: "/conversations", label: "Conversas" },
    ],
  },
  {
    title: "Automação",
    links: [
      { href: "/automations", label: "Automações" },
      { href: "/bots", label: "Bots" },
      { href: "/channels", label: "Canais" },
      { href: "/library", label: "Biblioteca" },
      { href: "/plans", label: "Planos" },
      { href: "/deliveries", label: "Entregas" },
      { href: "/funnel", label: "Funil / Ofertas" },
      { href: "/members", label: "Membros" },
    ],
  },
  {
    title: "Marketing",
    links: [
      { href: "/mailings", label: "Disparos / Agenda" },
      { href: "/channels", label: "Posts de Canal" },
      { href: "/segments", label: "Segmentos" },
      { href: "/links", label: "Links e Leads" },
    ],
  },
  {
    title: "Vendas",
    links: [
      { href: "/payments", label: "Pagamentos" },
      { href: "/shops", label: "Lojinha" },
      { href: "/sales-codes", label: "Códigos" },
    ],
  },
];
const TODOS_HREFS = groups.flatMap((g) => g.links.map((l) => l.href));

type ModeloOpt = { id: string; nome: string; cor: string };

/** Seletor global: filtra bots, canais, planos, pedidos etc. de todo o painel (cookie lido pelas APIs). */
function ModeloSelector() {
  const [modelos, setModelos] = useState<ModeloOpt[]>([]);
  const [semModelo, setSemModelo] = useState(0);
  const [atual, setAtual] = useState("");

  useEffect(() => {
    fetch("/api/modelos")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { modelos: ModeloOpt[]; semModelo: number } | null) => {
        setAtual(lerModeloCookie());
        if (!d) return;
        setModelos(d.modelos);
        setSemModelo(d.semModelo);
        // modelo salva no cookie foi excluída: volta para "todas"
        const c = lerModeloCookie();
        if (c && c !== "sem" && !d.modelos.some((m) => m.id === c)) {
          salvarModeloCookie("");
          setAtual("");
        }
      })
      .catch(() => undefined);
  }, []);

  function trocar(v: string) {
    salvarModeloCookie(v);
    setAtual(v);
    // as páginas buscam os dados no carregamento: recarrega para aplicar o filtro em tudo
    window.location.reload();
  }

  const cor = modelos.find((m) => m.id === atual)?.cor;
  return (
    <div className="mb-5 px-2">
      <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/35">
        <span>Modelo</span>
        <Link href="/modelos" className="normal-case tracking-normal text-white/40 hover:text-white">
          gerenciar
        </Link>
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#111a2e] px-2">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: cor || (atual === "sem" ? "#64748b" : "#ffffff40") }} />
        <select
          aria-label="Filtrar o painel por modelo"
          data-cookie={MODELO_COOKIE_NAME}
          value={atual}
          onChange={(e) => trocar(e.target.value)}
          className="w-full bg-transparent py-2 text-sm text-white outline-none"
        >
          <option value="" className="bg-[#0b1220]">Todas as modelos</option>
          {modelos.map((m) => (
            <option key={m.id} value={m.id} className="bg-[#0b1220]">
              {m.nome}
            </option>
          ))}
          {semModelo > 0 ? (
            <option value="sem" className="bg-[#0b1220]">
              Sem modelo ({semModelo})
            </option>
          ) : null}
        </select>
      </div>
    </div>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/10 bg-[#0b1220] px-3 py-5">
      <div className="mb-6 px-2">
        <div className="text-[10px] tracking-[0.2em] text-[#9dff14] uppercase">Ferramenta</div>
        <div className="mt-1 text-lg font-semibold text-white">HOT Ops</div>
      </div>
      <ModeloSelector />
      <nav className="flex-1 space-y-4 overflow-y-auto">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1 px-2 text-[10px] uppercase tracking-wider text-white/35">{g.title}</div>
            <div className="flex flex-col gap-0.5">
              {g.links.map((l) => {
                // subpáginas acendem o pai, a menos que a subpágina tenha link próprio (ex.: /channels/insights)
                const active =
                  l.href === "/"
                    ? pathname === "/"
                    : pathname === l.href || (pathname.startsWith(`${l.href}/`) && !TODOS_HREFS.includes(pathname));
                return (
                  <Link
                    key={l.href}
                    href={l.href}
                    className={`rounded-lg px-3 py-2 text-sm transition ${
                      active
                        ? "bg-white/10 text-white"
                        : "text-white/60 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    {l.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <button
        onClick={logout}
        className="mt-4 rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10"
      >
        Logout
      </button>
    </aside>
  );
}

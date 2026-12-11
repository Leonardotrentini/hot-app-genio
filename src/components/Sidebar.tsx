"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const groups = [
  {
    title: "Principal",
    links: [
      { href: "/", label: "Dashboard" },
      { href: "/statistics", label: "Estatísticas" },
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
      <nav className="flex-1 space-y-4 overflow-y-auto">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1 px-2 text-[10px] uppercase tracking-wider text-white/35">{g.title}</div>
            <div className="flex flex-col gap-0.5">
              {g.links.map((l) => {
                const active = pathname === l.href;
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

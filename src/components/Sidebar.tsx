"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bot,
  Boxes,
  CreditCard,
  Crosshair,
  FileText,
  Filter,
  Gem,
  GitBranch,
  Hash,
  Image as ImageIcon,
  LayoutDashboard,
  Link2,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  PackageCheck,
  Radio,
  Receipt,
  Store,
  Tag,
  Users,
  UserSquare2,
  Workflow,
  X,
} from "lucide-react";
import { MODELO_COOKIE_NAME, lerModeloCookie, salvarModeloCookie } from "@/components/modelo-cookie";

type Item = { href: string; label: string; icon: ComponentType<{ className?: string; strokeWidth?: number }> };

const groups: { title: string; links: Item[] }[] = [
  {
    title: "Visão geral",
    links: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/modelos", label: "Modelos", icon: UserSquare2 },
      { href: "/relatorio", label: "Relatório", icon: FileText },
      { href: "/statistics", label: "Estatísticas", icon: BarChart3 },
      { href: "/fluxo-insights", label: "Insights do fluxo", icon: Activity },
      { href: "/channels/insights", label: "Insights de canais", icon: Radio },
      { href: "/transactions", label: "Transações", icon: Receipt },
      { href: "/conversations", label: "Conversas", icon: MessageSquare },
    ],
  },
  {
    title: "Automação",
    links: [
      { href: "/automations", label: "Automações", icon: Workflow },
      { href: "/bots", label: "Bots", icon: Bot },
      { href: "/channels", label: "Canais e posts", icon: Hash },
      { href: "/library", label: "Biblioteca", icon: ImageIcon },
      { href: "/plans", label: "Planos", icon: Gem },
      { href: "/deliveries", label: "Entregas", icon: PackageCheck },
      { href: "/funnel", label: "Funil e ofertas", icon: GitBranch },
      { href: "/members", label: "Membros", icon: Users },
    ],
  },
  {
    title: "Marketing",
    links: [
      { href: "/mailings", label: "Disparos e agenda", icon: Megaphone },
      { href: "/segments", label: "Segmentos", icon: Filter },
      { href: "/links", label: "Links e leads", icon: Link2 },
      { href: "/tracking", label: "Rastreamento", icon: Crosshair },
    ],
  },
  {
    title: "Vendas",
    links: [
      { href: "/payments", label: "Pagamentos", icon: CreditCard },
      { href: "/shops", label: "Lojinha", icon: Store },
      { href: "/sales-codes", label: "Códigos", icon: Tag },
    ],
  },
];
const TODOS_HREFS = groups.flatMap((g) => g.links.map((l) => l.href));

function isActive(href: string, pathname: string) {
  // subpáginas acendem o pai, a menos que a subpágina tenha link próprio (ex.: /channels/insights)
  if (href === "/") return pathname === "/";
  return pathname === href || (pathname.startsWith(`${href}/`) && !TODOS_HREFS.includes(pathname));
}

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
    <div className="px-3">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[11px] font-medium tracking-[0.08em] text-white/30 uppercase">Modelo</span>
        <Link href="/modelos" className="text-[11px] text-white/35 transition-colors hover:text-white/80">
          Gerenciar
        </Link>
      </div>
      <div className="group relative flex h-9 items-center gap-2.5 rounded-lg border border-line bg-white/[0.03] px-2.5 transition-colors hover:border-line-strong hover:bg-white/[0.05]">
        <span
          className="h-2 w-2 shrink-0 rounded-full ring-2 ring-white/5"
          style={{ background: cor || (atual === "sem" ? "#64748b" : "rgb(255 255 255 / 0.3)") }}
        />
        <select
          aria-label="Filtrar o painel por modelo"
          data-cookie={MODELO_COOKIE_NAME}
          value={atual}
          onChange={(e) => trocar(e.target.value)}
          className="w-full cursor-pointer appearance-none bg-transparent pr-5 text-[13px] text-white/90 outline-none"
        >
          <option value="">Todas as modelos</option>
          {modelos.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nome}
            </option>
          ))}
          {semModelo > 0 ? <option value="sem">Sem modelo ({semModelo})</option> : null}
        </select>
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-white/35"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path d="m7 15 5 5 5-5M7 9l5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-4">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_4px_16px_-4px_rgb(197_242_107/0.5)]">
        <Boxes className="h-4 w-4" strokeWidth={2.25} />
      </span>
      <span className="text-[15px] font-semibold tracking-[-0.01em] text-white">HOT Ops</span>
    </Link>
  );
}

function NavContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center">
        <Brand />
      </div>
      <div className="pt-2 pb-4">
        <ModeloSelector />
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1 px-2.5 text-[11px] font-medium tracking-[0.08em] text-white/30 uppercase">
              {g.title}
            </div>
            <ul className="space-y-px">
              {g.links.map((l) => {
                const active = isActive(l.href, pathname);
                const Icon = l.icon;
                return (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={`group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors duration-150 ${
                        active
                          ? "bg-white/[0.07] font-medium text-white"
                          : "text-white/55 hover:bg-white/[0.04] hover:text-white/90"
                      }`}
                    >
                      {active ? (
                        <span className="absolute top-1/2 -left-3 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent" />
                      ) : null}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-white/35 group-hover:text-white/60"}`}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{l.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-3">
        <button
          onClick={logout}
          className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] text-white/45 transition-colors hover:bg-white/[0.04] hover:text-white/85"
        >
          <LogOut className="h-4 w-4" strokeWidth={1.75} />
          Sair
        </button>
      </div>
    </div>
  );
}

export function Sidebar() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const atual = groups.flatMap((g) => g.links).find((l) => isActive(l.href, pathname));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      {/* desktop */}
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 border-r border-line bg-[#0c0c0e] lg:block">
        <NavContent />
      </aside>

      {/* mobile: barra superior */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-canvas/80 px-4 backdrop-blur-xl lg:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="Abrir menu"
          className="-ml-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-white/70 hover:bg-white/[0.06] hover:text-white"
        >
          <Menu className="h-5 w-5" strokeWidth={1.75} />
        </button>
        <span className="truncate text-sm font-medium text-white/90">{atual?.label ?? "HOT Ops"}</span>
      </header>

      {/* mobile: gaveta */}
      <div className={`fixed inset-0 z-50 lg:hidden ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
        <div
          onClick={() => setOpen(false)}
          className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`}
        />
        <aside
          className={`absolute inset-y-0 left-0 w-[280px] max-w-[85vw] border-r border-line bg-[#0c0c0e] shadow-2xl transition-transform duration-200 ease-out ${
            open ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <button
            onClick={() => setOpen(false)}
            aria-label="Fechar menu"
            className="absolute top-3 right-3 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-white/50 hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
          <NavContent onNavigate={() => setOpen(false)} />
        </aside>
      </div>
    </>
  );
}

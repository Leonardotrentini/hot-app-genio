"use client";

/** Tabela padrão: busca, ordenação por coluna, linha clicável, skeleton e estado vazio embutidos. */
import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from "lucide-react";
import { Card, EmptyState, Skeleton } from "@/components/ui";

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** valor usado para ordenar (sem ele a coluna não ordena) */
  sort?: (row: T) => string | number;
  align?: "left" | "right" | "center";
  className?: string;
  /** some abaixo de 768px */
  hideOnMobile?: boolean;
};

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  search,
  searchPlaceholder = "Buscar",
  toolbar,
  empty,
  loading,
  initialSort,
  minWidth = 720,
}: {
  /** null = carregando */
  rows: T[] | null;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** texto pesquisável de cada linha; liga a busca */
  search?: (row: T) => string;
  searchPlaceholder?: string;
  toolbar?: ReactNode;
  empty?: { title: string; description?: string; icon?: ReactNode; action?: ReactNode };
  loading?: boolean;
  initialSort?: { key: string; dir: "asc" | "desc" };
  minWidth?: number;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(initialSort ?? null);

  const visiveis = useMemo(() => {
    if (!rows) return null;
    let r = rows;
    const termo = q.trim().toLowerCase();
    if (termo && search) r = r.filter((row) => search(row).toLowerCase().includes(termo));
    const col = sort && columns.find((c) => c.key === sort.key);
    if (col?.sort) {
      const f = col.sort;
      r = [...r].sort((a, b) => {
        const va = f(a);
        const vb = f(b);
        const d = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "pt-BR");
        return sort!.dir === "asc" ? d : -d;
      });
    }
    return r;
  }, [rows, q, search, sort, columns]);

  function ordenar(c: Column<T>) {
    if (!c.sort) return;
    setSort((s) => (s?.key === c.key ? (s.dir === "desc" ? { key: c.key, dir: "asc" } : null) : { key: c.key, dir: "desc" }));
  }

  const alinhar = (a?: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  const carregando = rows === null || loading;

  return (
    <div>
      {search || toolbar ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          {toolbar ? <div className="flex flex-wrap items-center gap-2">{toolbar}</div> : <span />}
          {search ? (
            <label className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-fg-4" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="h-8 w-full rounded-lg border border-line-strong bg-field pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-4 focus:border-accent/60 focus:ring-[3px] focus:ring-accent/15"
              />
            </label>
          ) : null}
        </div>
      ) : null}

      <Card flush>
        {carregando ? (
          <div className="space-y-px p-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : visiveis && visiveis.length === 0 ? (
          q ? (
            <EmptyState icon={<Search className="h-4 w-4" />} title="Nada encontrado" description={`Nenhum resultado para "${q}".`} />
          ) : (
            <EmptyState
              icon={empty?.icon}
              title={empty?.title ?? "Nada por aqui ainda"}
              description={empty?.description}
              action={empty?.action}
            />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth }}>
              <thead>
                <tr className="border-b border-line">
                  {columns.map((c, i) => {
                    const ativa = sort?.key === c.key;
                    return (
                      <th
                        key={c.key}
                        scope="col"
                        aria-sort={ativa ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                        className={`py-2.5 text-xs font-medium text-fg-3 ${alinhar(c.align)} ${i === 0 ? "pl-5" : "pl-3"} ${
                          i === columns.length - 1 ? "pr-5" : "pr-3"
                        } ${c.hideOnMobile ? "hidden md:table-cell" : ""}`}
                      >
                        {c.sort ? (
                          <button
                            type="button"
                            onClick={() => ordenar(c)}
                            className={`inline-flex items-center gap-1 rounded transition-colors hover:text-fg ${ativa ? "text-fg" : ""}`}
                          >
                            {c.header}
                            {ativa ? (
                              sort!.dir === "asc" ? (
                                <ArrowUp className="h-3 w-3" />
                              ) : (
                                <ArrowDown className="h-3 w-3" />
                              )
                            ) : (
                              <ChevronsUpDown className="h-3 w-3 opacity-40" />
                            )}
                          </button>
                        ) : (
                          c.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visiveis!.map((row) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`transition-colors hover:bg-white/[0.02] ${onRowClick ? "cursor-pointer" : ""}`}
                  >
                    {columns.map((c, i) => (
                      <td
                        key={c.key}
                        className={`py-3 align-middle ${alinhar(c.align)} ${i === 0 ? "pl-5" : "pl-3"} ${
                          i === columns.length - 1 ? "pr-5" : "pr-3"
                        } ${c.hideOnMobile ? "hidden md:table-cell" : ""} ${c.className ?? ""}`}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {visiveis && rows && visiveis.length > 0 ? (
        <div className="mt-2 px-1 text-2xs text-fg-4">
          {visiveis.length === rows.length ? `${rows.length} itens` : `${visiveis.length} de ${rows.length} itens`}
        </div>
      ) : null}
    </div>
  );
}

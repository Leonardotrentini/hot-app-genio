/** Filtro por pasta: "previas" mostra também o que está em "previas/start". */
export const dentroDaPasta = (pasta: string, filtro: string) => pasta === filtro || (filtro !== "" && pasta.startsWith(`${filtro}/`));

/** Pastas do filtro com o total de cada uma, incluindo as de cima ("previas") que só têm subpastas. */
export function pastasDaGrade(midias: { pasta: string }[]): [string, number][] {
  const nomes = new Set<string>();
  for (const { pasta } of midias) {
    const partes = pasta.split("/");
    partes.forEach((_, i) => nomes.add(partes.slice(0, i + 1).join("/")));
  }
  return [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => [n, midias.filter((m) => dentroDaPasta(m.pasta, n)).length]);
}

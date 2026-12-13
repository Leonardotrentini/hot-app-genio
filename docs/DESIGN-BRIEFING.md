# HOT Ops — Briefing de design e plano de ação

Redesign do painel com olhar de web designer sênior + front-end sênior.
Objetivo: um painel **minimalista, sofisticado, rápido de ler e gostoso de usar** — sem mexer em regra de negócio.

---

## 1. Diagnóstico (o que está feio e por quê)

### Visual
| Problema | Onde | Efeito |
|---|---|---|
| Lima neon `#9dff14` em ~70 lugares (botões, textos, bordas, badges, barras) | todo o painel | Visual "gamer/cripto", cansa o olho, nada se destaca porque tudo grita |
| Azul-marinho saturado (`#060b14`, `#0b1220`, `#111a2e`) + gradiente radial no `body` | fundo, cards, inputs | Aparência datada; três azuis quase iguais sem hierarquia clara |
| Cores escritas à mão (hex soltos) em 34 arquivos | páginas e componentes | Impossível ajustar o tema num lugar só |
| Cards com `rounded-2xl` + `p-5` + borda 10% em tudo | todas as listas | Página vira uma pilha de caixas; pouca densidade, muito ruído de borda |
| Títulos de KPI em CAIXA ALTA espalhados e com tamanhos diferentes | Dashboard, Transações, Insights | Hierarquia tipográfica inconsistente |
| Números sem `tabular-nums` | KPIs, valores em R$ | Números "dançam" e desalinham |
| Status em texto cru (`paid`, `pending`) | Transações | Parece debug, não produto |

### Usabilidade
| Problema | Efeito |
|---|---|
| Sidebar com 23 links só de texto, sem ícones, e **"Canais" duplicado** (Canais e Posts de Canal vão para `/channels`) | Difícil escanear; aviso de chave duplicada no React |
| Botão "Logout" vermelho e com borda no rodapé | Chama mais atenção que a navegação |
| Sem layout para celular: a sidebar de 256px fica fixa | Inutilizável no telefone |
| Conteúdo sem largura máxima | Em monitor grande as linhas ficam enormes |
| Foco de teclado quase invisível | Acessibilidade ruim |
| Estados vazios e de carregamento são só "—" ou texto solto | Painel parece quebrado enquanto carrega |

---

## 2. Direção de arte

**Conceito: "instrumento de precisão".** Escuro neutro (grafite, não azul), superfícies que se separam por luz sutil e não por bordas grossas, tipografia Geist bem hierarquizada, e **uma única cor de destaque usada com parcimônia** — só para o que é positivo, ativo ou importante.

Referências de linguagem: Linear, Vercel, Raycast, Stripe Dashboard (modo escuro).

### Princípios
1. **Cor é informação, não decoração.** Neutros fazem 95% do trabalho; o verde-lima aparece em dado positivo, estado ativo e foco.
2. **Hierarquia por tipografia e espaço**, não por caixas.
3. **Números são heróis**: grandes, `tabular-nums`, tracking negativo.
4. **Calma**: bordas 1px quase invisíveis, sombras internas leves, transições de 150ms.
5. **Uma fonte de verdade**: todo token no `globals.css`, nenhum hex solto em página.

---

## 3. Sistema de design (tokens)

### Cores
| Token | Valor | Uso |
|---|---|---|
| `canvas` | `#0a0a0b` | fundo da aplicação |
| `surface` | `#111113` | cards, painéis |
| `surface-2` | `#18181b` | hover, cabeçalho de tabela, itens elevados |
| `field` | `#0d0d0f` | inputs, selects, textareas |
| `line` | `rgb(255 255 255 / 7%)` | bordas padrão |
| `accent` | `#c5f26b` | lima refinado (menos saturado que o antigo) — positivo, ativo, foco |
| `accent-fg` | `#0a0a0b` | texto sobre o acento |
| texto | branco em 95 / 65 / 45 / 30% | primário / secundário / terciário / desabilitado |
| semânticas | `emerald-300`, `amber-300`, `red-300`, `sky-300` em fundos de 10% | sucesso, alerta, erro, info |

Botão primário passa a ser **branco quase puro com texto preto** (padrão premium); o lima fica para dados e estados.

### Tipografia (Geist)
| Papel | Estilo |
|---|---|
| Título de página | 22px, semibold, tracking -0.02em |
| Título de seção | 14px, medium, branco 90% |
| Corpo | 13–14px, branco 65% |
| Rótulo/legenda | 12px, branco 45% (sem caixa alta gritante) |
| Eyebrow | 11px, caixa alta, tracking 0.08em, branco 35% |
| KPI | 26–28px, semibold, `tabular-nums`, tracking -0.02em |

### Forma e espaço
- Raios: 8px (campos, botões), 12px (cards), 999px (badges).
- Grade de 4px; cards com 20px de respiro; seções separadas por 32px.
- Sombra: `inset 0 1px 0 rgb(255 255 255 / 4%)` no topo dos cards (luz sutil) — sem sombras pesadas.
- Foco: anel de 2px no acento a 40% com offset — visível e elegante.
- Movimento: 150ms ease-out em hover/foco; nada de animação gratuita.

---

## 4. Plano de ação

### Fase 1 — Fundação (tokens e base)
1. Reescrever `globals.css`: tokens via `@theme` do Tailwind v4 (`bg-surface`, `text-accent`, `border-line`…), fundo neutro sem gradiente, seleção de texto, scrollbar fina, `color-scheme: dark`, foco visível global, `tabular-nums` utilitário.
2. Codemod: trocar todos os hex soltos de tema (`#9dff14`, `#111a2e`, `#0b1220`, `#0a121f`, `#b8ff4d`, `#d8ff9a`) pelos tokens. Cores que são **dado** (cor da modelo, cor do segmento, prévia do Telegram) ficam como estão.
3. Instalar `lucide-react` para ícones finos e consistentes.

### Fase 2 — Biblioteca de componentes (`src/components/ui.tsx`)
Mantendo a API atual (nenhuma página quebra) e adicionando:
- `Card` (raio 12, luz interna, variante `flush` sem padding), `CardHeader`.
- `Button`: variantes `primary` (branco), `secondary`, `ghost`, `danger`, `accent`; tamanhos `sm`/`md`; estado de carregamento.
- `Input`, `Select`, `TextArea`: altura 36px, fundo `field`, foco com anel.
- `Label`, `PageHeader` (com eyebrow opcional e ações alinhadas).
- `Stat` refeito: rótulo discreto, número grande tabular, linha de apoio e ícone opcional.
- Novos: `Badge` (tons neutro/sucesso/alerta/erro/info/acento), `EmptyState`, `Skeleton`, `StatusBadge` para pedidos.
- `insights-ui`: `Kpi`, `Barras`, `MiniBar` usando os tokens.

### Fase 3 — Shell da aplicação
1. **Sidebar** nova: logo-marca compacta, seletor de modelo refinado, grupos com ícone por item, item ativo com fundo sutil + marcador de acento, remoção do link duplicado, "Sair" discreto no rodapé.
2. **Mobile**: barra superior com botão de menu e gaveta lateral com overlay; fecha ao navegar.
3. **Conteúdo** com largura máxima de 1280px, padding responsivo e sidebar fixa (sticky) na altura da tela.

### Fase 4 — Telas de maior uso
1. **Login**: cartão limpo centralizado, marca, sem grade/gradiente neon.
2. **Dashboard**: KPIs com ícones e hierarquia (faturamento em destaque), atalhos como lista de ações com ícone e seta.
3. **Transações**: KPIs padronizados, filtro em abas segmentadas, lista em tabela densa com `StatusBadge` e valores em R$ formatados.
4. Demais telas herdam automaticamente o novo visual via tokens + componentes.

### Fase 5 — Verificação
- Rodar `tsc` e `eslint`.
- Abrir o painel no navegador, conferir desktop e celular (375px), estados de foco e hover.
- Checar console sem erros.

### Próximas ondas (fora deste ciclo)
- Converter listas longas restantes (Canais, Biblioteca, Bots) para tabelas densas com `Badge`.
- Toasts para feedback de ações no lugar de `alert()`.
- Paleta de comandos (Ctrl+K) para navegar entre as 22 telas.
- Skeletons por página no carregamento.

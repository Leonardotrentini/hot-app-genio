/**
 * Conta única dos Insights do fluxo. Cada lead que entrou vira UMA jornada (o que recebeu, onde saiu, o que
 * espera, se gerou Pix, se pagou) e todo número da página é uma contagem dessas jornadas. Sem banco aqui.
 */

/** Abaixo disso a porcentagem não diz nada: sem comparação, vazamento nem sacada. */
export const MIN_LEADS = 30;
/** Bloqueio a partir daqui pinta a linha de vermelho. */
export const BLOQUEIO_ALTO_PCT = 10;

/** Linha do /start: quem saiu, gerou Pix ou pagou antes de receber qualquer etapa. */
export const ENTRADA = "entrada";
/** Etapa que não foi informada no cálculo. Na página não acontece: as apagadas também viram linhas. */
export const FORA = "fora";

/** Interagiu há menos que isso = ativo. */
export const ATIVO_MS = 24 * 3600_000;

export const STATUS = ["comprou", "bloqueou", "pix", "cadencia_ativo", "cadencia_parado", "terminou"] as const;
export type Status = (typeof STATUS)[number];

export type Aba = "novos" | "clientes";
export const GATILHOS_DA_ABA: Record<Aba, string[]> = {
  novos: ["start", "apos_start", "sem_compra"],
  clientes: ["apos_compra", "vencendo", "vencido"],
};

export type LeadIn = {
  botId: string;
  userId: string;
  nome: string | null;
  username: string | null;
  conversaId: string | null;
  entrouEm: Date;
  origem: string | null;
  bloqueado: boolean;
};
export type EventoIn = { botId: string; userId: string; tipo: string; stepId: string | null; em: Date; meta?: string | null };
export type PedidoIn = { botId: string; userId: string; status: string; valorCents: number; criadoEm: Date; pagoEm: Date | null; expiraEm: Date | null };
/** flow_v2 na fila e mensagens da recuperação de Pix (na fila ou enviadas). */
export type EnvioIn = {
  botId: string;
  userId: string;
  tipo: string;
  status: string;
  stepId?: string | null;
  recuperacao?: { when: string; delayMinutes: number } | null;
  runAt: Date;
  enviadoEm: Date;
};
export type EtapaIn = {
  id: string;
  botId: string;
  bot: string;
  gatilho: string;
  atrasoMinutos: number;
  atrasoSegundos: number;
  ordem: number;
  texto: string;
  midia: { id: string; tipo: string; nome: string } | null;
  temPlanos: boolean;
  ativa: boolean;
  /** não existe mais no fluxo: sem texto, e não dá para saber se mostrava os planos */
  apagada?: boolean;
};
/** Toque em botão ou mensagem que a pessoa mandou para o bot. /start não é interação: é a entrada. */
export type InteracaoIn = { botId: string; userId: string; em: Date };
export type Dados = { leads: LeadIn[]; eventos: EventoIn[]; pedidos: PedidoIn[]; envios: EnvioIn[]; interacoes: InteracaoIn[] };

export type Jornada = {
  lead: LeadIn;
  status: Status;
  /** etapas recebidas com sucesso depois de entrar */
  recebeu: Set<string>;
  viuOferta: boolean;
  /** gerou Pix sem ter recebido a etapa da oferta (abriu os planos por um botão) */
  ofertaPorBotao: boolean;
  /** recebeu etapa do /start que foi apagada: pode ter visto a oferta nela */
  ofertaIncerta: boolean;
  /** etapa em que estava quando bloqueou (null = não bloqueou) */
  saiuEm: string | null;
  /** etapas depois das quais tocou em botão ou escreveu, antes de receber a seguinte */
  interagiuEm: Set<string>;
  /** etapa em que estava na última interação, contando gerar Pix (ENTRADA = nunca interagiu; null = bloqueou) */
  parouEm: string | null;
  /** interagiu nas últimas 24 h */
  ativo: boolean;
  /** próxima etapa na fila (null = nada a receber) */
  proxima: string | null;
  /** etapa antes do primeiro Pix (null = não gerou) */
  pixEm: string | null;
  /** etapa do primeiro pedido pago (null = não pagou) */
  vendaEm: string | null;
  pagouEm: Date | null;
  pedidos: PedidoIn[];
  receitaPorEtapa: Map<string, number>;
  recuperacoes: { chave: string; em: Date }[];
  ultima: { stepId: string | null; recuperacao: string | null; em: Date } | null;
};

export const PIX_VALE_MS = 30 * 60_000;
const NA_FILA = ["pending", "processing"];
const RECUPERACAO = ["pix_recovery", "pix_recovery_late", "pix_reminder", "downsell"];

export const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const chaveLead = (x: { botId: string; userId: string }) => `${x.botId}|${x.userId}`;
export const chaveRecuperacao = (r: { when: string; delayMinutes: number }) => `${r.when}:${r.delayMinutes}`;
const atraso = (e: EtapaIn) => e.atrasoMinutos * 60 + e.atrasoSegundos;

function agrupar<T extends { botId: string; userId: string }>(xs: T[]) {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = chaveLead(x);
    const l = m.get(k);
    if (l) l.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/** Etapas que mostram os planos em cada bot: as do /start; se não houver, qualquer uma da cadência. */
export function etapasDaOferta(etapas: EtapaIn[]) {
  const ids = new Set<string>();
  for (const bot of new Set(etapas.map((e) => e.botId))) {
    const comPlanos = etapas.filter((e) => e.botId === bot && e.temPlanos);
    const start = comPlanos.filter((e) => e.gatilho === "start");
    for (const e of start.length ? start : comPlanos.filter((x) => GATILHOS_DA_ABA.novos.includes(x.gatilho))) ids.add(e.id);
  }
  return ids;
}

export function montarJornadas(d: Dados, etapas: EtapaIn[], agora: Date): Jornada[] {
  const eventos = agrupar(d.eventos);
  const pedidos = agrupar(d.pedidos);
  const envios = agrupar(d.envios);
  const interacoes = agrupar(d.interacoes);
  const conhecidas = new Set(etapas.map((e) => e.id));
  const ativas = new Set(etapas.filter((e) => e.ativa).map((e) => e.id));
  const oferta = etapasDaOferta(etapas);
  const apagadas = new Set(etapas.filter((e) => e.apagada).map((e) => e.id));
  const t = agora.getTime();

  return d.leads.map((lead) => {
    const k = chaveLead(lead);
    const entrou = lead.entrouEm.getTime();
    const evs = (eventos.get(k) ?? []).filter((e) => e.em.getTime() >= entrou).sort((a, b) => a.em.getTime() - b.em.getTime());
    const recebidas = evs.filter((e) => e.tipo === "flow_enviado" && e.stepId);
    /** última etapa recebida até aquele momento */
    const etapaEm = (quando: Date) => {
      const e = recebidas.filter((x) => x.em.getTime() <= quando.getTime()).at(-1);
      return e ? (conhecidas.has(e.stepId!) ? e.stepId! : FORA) : ENTRADA;
    };

    const meus = (pedidos.get(k) ?? [])
      .filter((p) => p.criadoEm.getTime() >= entrou || (p.pagoEm && p.pagoEm.getTime() >= entrou))
      .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime());
    const pagos = meus.filter((p) => p.status === "paid" && p.pagoEm).sort((a, b) => a.pagoEm!.getTime() - b.pagoEm!.getTime());
    const receitaPorEtapa = new Map<string, number>();
    for (const p of pagos) {
      const e = etapaEm(p.criadoEm);
      receitaPorEtapa.set(e, (receitaPorEtapa.get(e) ?? 0) + p.valorCents);
    }

    const fila = envios.get(k) ?? [];
    const recuperacoes = fila
      .filter((e) => e.status === "sent" && e.recuperacao && e.enviadoEm.getTime() >= entrou)
      .map((e) => ({ chave: chaveRecuperacao(e.recuperacao!), em: e.enviadoEm }))
      .sort((a, b) => a.em.getTime() - b.em.getTime());

    const proxima = lead.bloqueado
      ? null
      : (fila
          .filter((e) => e.tipo === "flow_v2" && NA_FILA.includes(e.status) && e.stepId && ativas.has(e.stepId))
          .sort((a, b) => a.runAt.getTime() - b.runAt.getTime())[0]?.stepId ?? null);

    // bloqueio sem evento (dados antigos): conta na última etapa recebida
    const bloqueio = evs.filter((e) => e.tipo === "bloqueou_bot").at(-1)?.em ?? agora;
    const pixAberto =
      meus.some((p) => p.status === "pending" && (p.expiraEm?.getTime() ?? p.criadoEm.getTime() + PIX_VALE_MS) > t) ||
      fila.some((e) => RECUPERACAO.includes(e.tipo) && NA_FILA.includes(e.status));

    const toques = (interacoes.get(k) ?? []).map((i) => i.em).filter((em) => em.getTime() >= entrou);
    const ultimaInteracao = Math.max(0, ...toques.map((em) => em.getTime()), ...meus.map((p) => p.criadoEm.getTime()).filter((c) => c >= entrou));
    const ativo = ultimaInteracao > 0 && t - ultimaInteracao < ATIVO_MS;

    const status: Status = pagos.length
      ? "comprou"
      : lead.bloqueado
        ? "bloqueou"
        : pixAberto
          ? "pix"
          : proxima
            ? ativo
              ? "cadencia_ativo"
              : "cadencia_parado"
            : "terminou";
    const recebeu = new Set(recebidas.map((e) => e.stepId!));
    const recebeuOferta = [...recebeu].some((id) => oferta.has(id));

    const ultEtapa = recebidas.at(-1);
    const ultRec = recuperacoes.at(-1);
    const ultima =
      ultRec && (!ultEtapa || ultRec.em > ultEtapa.em)
        ? { stepId: null, recuperacao: ultRec.chave, em: ultRec.em }
        : ultEtapa
          ? { stepId: ultEtapa.stepId, recuperacao: null, em: ultEtapa.em }
          : null;

    return {
      lead,
      status,
      recebeu,
      viuOferta: recebeuOferta || meus.length > 0,
      ofertaPorBotao: !recebeuOferta && meus.length > 0,
      ofertaIncerta: !recebeuOferta && !meus.length && [...recebeu].some((id) => apagadas.has(id)),
      saiuEm: lead.bloqueado ? etapaEm(bloqueio) : null,
      interagiuEm: new Set(toques.map(etapaEm)),
      parouEm: lead.bloqueado ? null : ultimaInteracao ? etapaEm(new Date(ultimaInteracao)) : ENTRADA,
      ativo,
      proxima,
      pixEm: meus.length ? etapaEm(meus[0].criadoEm) : null,
      vendaEm: pagos.length ? etapaEm(pagos[0].criadoEm) : null,
      pagouEm: pagos[0]?.pagoEm ?? null,
      pedidos: meus,
      receitaPorEtapa,
      recuperacoes,
      ultima,
    };
  });
}

// ───────────────────────── Resumos ─────────────────────────

export type Linha = {
  id: string;
  botId: string;
  bot: string;
  gatilho: string;
  atrasoMinutos: number;
  atrasoSegundos: number;
  texto: string;
  midia: EtapaIn["midia"];
  temPlanos: boolean;
  ativa: boolean;
  apagada: boolean;
  chegaram: number;
  interagiram: number;
  interagiramPct: number | null;
  pararam: number;
  sairam: number;
  sairamPct: number | null;
  pix: number;
  vendas: number;
  receitaCents: number;
  aCaminho: number;
};

export function atrasoTxt({ atrasoMinutos: min, atrasoSegundos: seg = 0 }: { atrasoMinutos: number; atrasoSegundos?: number }) {
  if (seg) return min ? `${min} min ${seg} s` : `${seg} s`;
  if (min === 0) return "na hora";
  if (min % 1440 === 0) return `${min / 1440} d`;
  if (min % 60 === 0) return `${min / 60} h`;
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

const receita = (js: Jornada[], etapa?: string) =>
  js.reduce((s, j) => s + (etapa ? (j.receitaPorEtapa.get(etapa) ?? 0) : [...j.receitaPorEtapa.values()].reduce((a, b) => a + b, 0)), 0);

/** Linhas da tabela: a entrada (só na aba de leads novos), as etapas da aba em ordem e o que ficou fora delas. */
export function linhasDaCadencia(js: Jornada[], etapas: EtapaIn[], aba: Aba) {
  const gatilhos = GATILHOS_DA_ABA[aba];
  const daAba = etapas
    .filter((e) => gatilhos.includes(e.gatilho))
    .sort(
      (a, b) =>
        a.bot.localeCompare(b.bot) ||
        a.botId.localeCompare(b.botId) ||
        gatilhos.indexOf(a.gatilho) - gatilhos.indexOf(b.gatilho) ||
        // "vencendo" conta para trás: a de 24 h antes sai primeiro que a de 3 h antes
        (a.gatilho === "vencendo" ? atraso(b) - atraso(a) : atraso(a) - atraso(b)) ||
        a.ordem - b.ordem,
    );
  const contar = (e: Omit<Linha, "chegaram" | "interagiram" | "interagiramPct" | "pararam" | "sairam" | "sairamPct" | "pix" | "vendas" | "receitaCents" | "aCaminho">, chegaram: number): Linha => {
    const sairam = js.filter((j) => j.saiuEm === e.id).length;
    const interagiram = js.filter((j) => j.interagiuEm.has(e.id)).length;
    return {
      ...e,
      chegaram,
      interagiram,
      interagiramPct: pct(interagiram, chegaram),
      pararam: js.filter((j) => j.parouEm === e.id).length,
      sairam,
      sairamPct: pct(sairam, chegaram),
      pix: js.filter((j) => j.pixEm === e.id).length,
      vendas: js.filter((j) => j.vendaEm === e.id).length,
      receitaCents: receita(js, e.id),
      aCaminho: js.filter((j) => j.proxima === e.id).length,
    };
  };
  const linhas = daAba.map((e) =>
    contar(
      {
        id: e.id,
        botId: e.botId,
        bot: e.bot,
        gatilho: e.gatilho,
        atrasoMinutos: e.atrasoMinutos,
        atrasoSegundos: e.atrasoSegundos,
        texto: e.texto,
        midia: e.midia,
        temPlanos: e.temPlanos,
        ativa: e.ativa,
        apagada: Boolean(e.apagada),
      },
      js.filter((j) => j.recebeu.has(e.id)).length,
    ),
  );
  if (aba === "novos") {
    linhas.unshift(
      contar(
        { id: ENTRADA, botId: "", bot: "", gatilho: "start", atrasoMinutos: 0, atrasoSegundos: 0, texto: "Entrou pelo /start, antes da primeira etapa", midia: null, temPlanos: false, ativa: true, apagada: false },
        js.length,
      ),
    );
  }
  const total = {
    sairam: js.filter((j) => j.saiuEm).length,
    pararam: js.filter((j) => j.parouEm).length,
    pix: js.filter((j) => j.pixEm).length,
    vendas: js.filter((j) => j.vendaEm).length,
    receitaCents: receita(js),
    aCaminho: js.filter((j) => j.proxima).length,
  };
  const soma = (k: keyof typeof total) => linhas.reduce((s, l) => s + l[k], 0);
  const fora = {
    sairam: total.sairam - soma("sairam"),
    pararam: total.pararam - soma("pararam"),
    pix: total.pix - soma("pix"),
    vendas: total.vendas - soma("vendas"),
    receitaCents: total.receitaCents - soma("receitaCents"),
    aCaminho: total.aCaminho - soma("aCaminho"),
  };
  return { linhas, fora, total };
}

export function funil(js: Jornada[]) {
  const blocos = [js, js.filter((j) => j.viuOferta), js.filter((j) => j.pixEm), js.filter((j) => j.vendaEm)];
  /** quem está no bloco i e não chegou ao i+1: bloqueou (saiu) ou ficou, ativo ou sem interagir há 24 h */
  const entre = [0, 1, 2].map((i) => {
    const seguiu = new Set(blocos[i + 1]);
    const parou = blocos[i].filter((j) => !seguiu.has(j));
    const sairam = parou.filter((j) => j.saiuEm).length;
    const ativos = parou.filter((j) => !j.saiuEm && j.ativo).length;
    return { sairam, ficaram: parou.length - sairam, ativos, parados: parou.length - sairam - ativos };
  });
  return {
    entraram: js.length,
    viram: blocos[1].length,
    geraramPix: blocos[2].length,
    pagaram: blocos[3].length,
    receitaCents: receita(js),
    ofertaPorBotao: js.filter((j) => j.ofertaPorBotao).length,
    ofertaIncompleta: js.filter((j) => j.ofertaIncerta).length,
    entre,
  };
}

export function contarStatus(js: Jornada[]) {
  return STATUS.map((s) => {
    const n = js.filter((j) => j.status === s).length;
    return { status: s, leads: n, pct: pct(n, js.length) };
  });
}

/** Etapa com a maior % de saída, só entre as que alcançaram gente suficiente. */
export function maiorVazamento(linhas: Linha[]) {
  const comBase = linhas.filter((l) => l.chegaram >= MIN_LEADS);
  if (!comBase.length) return { situacao: "poucos" as const, id: null };
  const pior = [...comBase].sort((a, b) => b.sairam / b.chegaram - a.sairam / a.chegaram || b.sairam - a.sairam)[0];
  if (!pior.sairam) return { situacao: "nenhum" as const, id: null };
  return { situacao: "ok" as const, id: pior.id, sairam: pior.sairam, chegaram: pior.chegaram, pct: Math.round((pior.sairam / pior.chegaram) * 100) };
}

/** "A oferta de 50 s", "A mensagem de 4 min"… */
export function nomeDaLinha(l: Pick<Linha, "id" | "gatilho" | "temPlanos" | "atrasoMinutos" | "atrasoSegundos" | "bot" | "apagada">, comBot = false) {
  if (l.id === ENTRADA) return "A entrada (/start, antes da primeira etapa)";
  const quando = atrasoTxt(l);
  const onde = { sem_compra: " sem compra", apos_compra: " depois da compra", vencendo: " antes de vencer", vencido: " depois de vencer" }[l.gatilho] ?? "";
  return `${l.gatilho === "start" && l.temPlanos ? "A oferta" : "A mensagem"} ${quando === "na hora" ? quando : `de ${quando}`}${onde}${l.apagada ? " (já apagada do fluxo)" : ""}${comBot ? ` (${l.bot})` : ""}`;
}

const n1 = (v: number | null) => `${(v ?? 0).toLocaleString("pt-BR")}%`;
const leadsTxt = (n: number) => `${n} ${n === 1 ? "lead" : "leads"}`;

/** Frases factuais, só com base de MIN_LEADS. Não dizem o porquê e não elogiam etapa sem venda. */
export function sacadas(linhas: Linha[], horas: { hora: number; entraram: number }[], comBot = false): string[] {
  const base = linhas.filter((l) => l.chegaram >= MIN_LEADS);
  const out: string[] = [];
  const vendeu = base.filter((l) => l.vendas > 0).sort((a, b) => b.vendas / b.chegaram - a.vendas / a.chegaram)[0];
  if (vendeu) out.push(`${nomeDaLinha(vendeu, comBot)} é a que mais converte: ${vendeu.vendas} de ${leadsTxt(vendeu.chegaram)} pagaram (${n1(pct(vendeu.vendas, vendeu.chegaram))}).`);
  else if (base.length) out.push(`Nenhuma etapa com ${MIN_LEADS} leads ou mais teve venda até agora.`);
  const pix = base.filter((l) => l.pix > 0).sort((a, b) => b.pix / b.chegaram - a.pix / a.chegaram)[0];
  if (pix) out.push(`${nomeDaLinha(pix, comBot)} gerou Pix para ${pix.pix} de ${leadsTxt(pix.chegaram)} (${n1(pct(pix.pix, pix.chegaram))}), a maior taxa entre as etapas.`);
  const altas = base.filter((l) => (l.sairamPct ?? 0) >= BLOQUEIO_ALTO_PCT);
  if (altas.length > 1)
    out.push(`${altas.length} etapas perderam ${BLOQUEIO_ALTO_PCT}% ou mais de quem chegou; juntas, ${altas.reduce((s, l) => s + l.sairam, 0)} bloqueios.`);
  const entraram = horas.reduce((s, h) => s + h.entraram, 0);
  if (entraram >= MIN_LEADS) {
    const janela = horas.map((h, i) => ({ h: h.hora, n: h.entraram + horas[(i + 1) % 24].entraram + horas[(i + 2) % 24].entraram })).sort((a, b) => b.n - a.n)[0];
    out.push(`${Math.round((janela.n / entraram) * 100)}% dos leads entraram entre ${janela.h}h e ${(janela.h + 3) % 24}h (${janela.n} de ${entraram}).`);
  }
  return out;
}

/** Recuperação de Pix em leads únicos: cada pagamento conta para a última mensagem recebida antes dele. */
export function recuperacaoPix(js: Jornada[], configuradas: { when: string; delayMinutes: number }[], agora: Date) {
  const comPix = js.filter((j) => j.pixEm);
  const pedidos = comPix.flatMap((j) => j.pedidos);
  const chaves = new Set([...configuradas.map(chaveRecuperacao), ...comPix.flatMap((j) => j.recuperacoes.map((r) => r.chave))]);
  const ultimaAntes = (j: Jornada) => (j.pagouEm ? (j.recuperacoes.filter((r) => r.em <= j.pagouEm!).at(-1)?.chave ?? null) : undefined);
  const mensagens = [...chaves]
    .map((chave) => {
      const [when, d] = chave.split(":");
      return {
        chave,
        when,
        delayMinutes: Number(d),
        receberam: comPix.filter((j) => j.recuperacoes.some((r) => r.chave === chave)).length,
        pagaram: comPix.filter((j) => ultimaAntes(j) === chave).length,
      };
    })
    .sort((a, b) => a.delayMinutes - b.delayMinutes);
  const venceu = (p: PedidoIn) => p.status === "expired" || (p.status === "pending" && (p.expiraEm?.getTime() ?? p.criadoEm.getTime() + PIX_VALE_MS) <= agora.getTime());
  const pagos = pedidos.filter((p) => p.status === "paid").length;
  return {
    leads: comPix.length,
    pix: pedidos.length,
    pixPagos: pagos,
    taxaPagamento: pct(pagos, pedidos.length),
    lembretes: mensagens.filter((m) => m.when === "after_pix"),
    venceram: comPix.filter((j) => j.pedidos.some(venceu)).length,
    ofertas: mensagens.filter((m) => m.when === "after_expiry"),
    pagaram: comPix.filter((j) => j.vendaEm).length,
    pagaramSemMensagem: comPix.filter((j) => ultimaAntes(j) === null).length,
  };
}

/** Lista pedida no clique: "todos", "viram", "geraram", "pagaram", "sairam", "status:<s>", "chegaram|interagiram|pararam|sairam|caminho|pix|vendas:<etapa>". */
export function filtrarJornadas(js: Jornada[], lista: string): Jornada[] {
  const [tipo, alvo] = lista.split(":");
  const f: Record<string, (j: Jornada) => boolean> = {
    todos: () => true,
    viram: (j) => j.viuOferta,
    geraram: (j) => Boolean(j.pixEm),
    pagaram: (j) => Boolean(j.vendaEm),
    status: (j) => j.status === alvo,
    chegaram: (j) => alvo === ENTRADA || j.recebeu.has(alvo),
    interagiram: (j) => j.interagiuEm.has(alvo),
    pararam: (j) => j.parouEm === alvo,
    sairam: (j) => (alvo ? j.saiuEm === alvo : Boolean(j.saiuEm)),
    caminho: (j) => j.proxima === alvo,
    pix: (j) => j.pixEm === alvo,
    vendas: (j) => j.vendaEm === alvo,
  };
  if (!f[tipo]) throw new Error("Lista inválida");
  return js.filter(f[tipo]);
}

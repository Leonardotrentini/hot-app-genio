"use client";

/** Prévia de uma mensagem do bot como ela aparece no Telegram (tema escuro do app). */
import { Fragment, useState, type ReactNode } from "react";
import { Film, ImageIcon, Lock, Mic, Sparkles, Timer } from "lucide-react";
import { textoPlanosPadrao } from "@/lib/botoes";
import { VideoPrevia } from "@/components/video-previa";

const TAGS_OK = new Set(["b", "strong", "i", "em", "u", "ins", "s", "strike", "del", "code", "pre", "a", "tg-spoiler", "blockquote"]);

/** O Telegram também deixa azul, sozinho, link solto, @usuario e #hashtag. */
function comLinks(t: string): ReactNode {
  const partes = t.split(/((?:https?:\/\/|\bt\.me\/)[^\s<]+|(?<![\w@.])@[A-Za-z]\w{3,31}|(?<![\w#&])#[\p{L}_][\p{L}\p{N}_]*)/u);
  if (partes.length === 1) return t;
  return partes.map((x, i) => (i % 2 ? <span key={i} className="text-[#6ab3f3]">{x}</span> : x));
}

/** Converte o HTML do Telegram em nós React seguros (só as tags que o Telegram aceita). */
export function renderHtml(html: string): ReactNode[] {
  const out: ReactNode[] = [];
  const stack: { tag: string; href?: string; children: ReactNode[] }[] = [{ tag: "root", children: out }];
  const re = /<\/?([a-z-]+)([^>]*)>|([^<]+)|(<)/gi;
  let m: RegExpExecArray | null;
  let k = 0;
  const decode = (t: string) =>
    t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

  while ((m = re.exec(html))) {
    const topo = stack[stack.length - 1];
    if (m[3] !== undefined || m[4] !== undefined) {
      const t = decode(m[3] ?? m[4]);
      topo.children.push(stack.some((s) => ["a", "code", "pre"].includes(s.tag)) ? t : comLinks(t));
      continue;
    }
    const tag = m[1].toLowerCase();
    if (!TAGS_OK.has(tag)) continue;
    if (m[0].startsWith("</")) {
      const i = stack.map((s) => s.tag).lastIndexOf(tag);
      if (i <= 0) continue;
      while (stack.length > i) {
        const fechado = stack.pop()!;
        stack[stack.length - 1].children.push(elemento(fechado, k++));
      }
    } else {
      const href = /href\s*=\s*"([^"]*)"/i.exec(m[2])?.[1];
      stack.push({ tag, href, children: [] });
    }
  }
  while (stack.length > 1) {
    const aberto = stack.pop()!;
    stack[stack.length - 1].children.push(elemento(aberto, k++));
  }
  return out;
}

function elemento(n: { tag: string; href?: string; children: ReactNode[] }, key: number): ReactNode {
  const c = n.children.map((x, i) => <Fragment key={i}>{x}</Fragment>);
  switch (n.tag) {
    case "b":
    case "strong":
      return <strong key={key} className="font-semibold">{c}</strong>;
    case "i":
    case "em":
      return <em key={key}>{c}</em>;
    case "u":
    case "ins":
      return <u key={key}>{c}</u>;
    case "s":
    case "strike":
    case "del":
      return <s key={key}>{c}</s>;
    case "code":
      return <code key={key} className="rounded bg-black/30 px-1 font-mono text-[0.9em]">{c}</code>;
    case "pre":
      return <pre key={key} className="my-1 overflow-x-auto rounded bg-black/30 p-2 font-mono text-[0.9em]">{c}</pre>;
    case "a":
      return (
        <span key={key} className="text-[#6ab3f3] underline-offset-2 hover:underline" title={n.href}>
          {c}
        </span>
      );
    case "tg-spoiler":
      return <TextoEscondido key={key}>{c}</TextoEscondido>;
    case "blockquote":
      return (
        <span key={key} className="my-1 block border-l-[3px] border-[#6ab3f3] pl-2">
          {c}
        </span>
      );
    default:
      return <Fragment key={key}>{c}</Fragment>;
  }
}

/** Spoiler de texto: aparece ao tocar, como no Telegram. */
function TextoEscondido({ children }: { children: ReactNode }) {
  const [aberto, setAberto] = useState(false);
  return (
    <span
      onClick={() => setAberto((a) => !a)}
      title="Toque para mostrar"
      className={`cursor-pointer rounded ${aberto ? "bg-white/10" : "bg-white/25 text-transparent select-none"}`}
    >
      {children}
    </span>
  );
}

export function MidiaDoChat({ midia, spoiler }: { midia: { id?: string; tipo: string; nome: string }; spoiler?: boolean }) {
  const [revelada, setRevelada] = useState(false);
  const [fotoPronta, setFotoPronta] = useState(false);
  const coberta = spoiler && !revelada && midia.tipo !== "document";
  return (
    <div className="relative overflow-hidden">
      <div className={coberta ? "scale-110 blur-2xl" : ""} inert={coberta}>
        {midia.id && midia.tipo === "video" ? (
          <VideoPrevia key={midia.id} id={midia.id} nome={midia.nome} />
        ) : (
          <div className={`relative flex w-full flex-col items-center justify-center gap-1.5 bg-[#0f1923] text-[#6d7f8f] ${fotoPronta ? "" : "min-h-40"}`}>
            {fotoPronta ? null : midia.tipo === "video" ? <Film className="h-7 w-7" strokeWidth={1.5} /> : <ImageIcon className="h-7 w-7" strokeWidth={1.5} />}
            {fotoPronta ? null : <span className="max-w-[90%] truncate text-2xs">{midia.nome}</span>}
            {midia.id && midia.tipo === "photo" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={midia.id}
                src={`/api/media/${midia.id}/preview`}
                alt=""
                onLoad={() => setFotoPronta(true)}
                onError={(e) => (e.currentTarget.style.display = "none")}
                className={`block max-h-[480px] w-full object-contain ${fotoPronta ? "" : "absolute inset-0 opacity-0"}`}
              />
            ) : null}
          </div>
        )}
      </div>
      {coberta ? (
        <button
          type="button"
          onClick={() => setRevelada(true)}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/25 text-xs font-medium text-white"
        >
          <Sparkles className="h-6 w-6" /> Toque para ver
        </button>
      ) : null}
    </div>
  );
}

export type PreviewButton = { texto: string; tipo?: "url" | "plano" | "mostrar_planos" | "etapa" };

export function TelegramPreview({
  botName,
  texto,
  midia,
  audio,
  botoes = [],
  planos = [],
  textoPlanos,
  desconto,
  hora = "12:00",
  vazio = "Escreva a mensagem para ver a prévia.",
  spoiler,
  protegida,
  apagarEm,
  efeito,
  avatar,
}: {
  botName: string;
  texto: string;
  /** com `id`, a foto aparece de verdade; sem ele, só o ícone e o nome */
  midia?: { id?: string; tipo: string; nome: string } | null;
  audio?: boolean;
  botoes?: PreviewButton[];
  /** planos mostrados depois da mensagem (botões de compra) */
  planos?: { nome: string; preco: string }[];
  /** texto acima desses planos (em branco = o padrão) */
  textoPlanos?: string;
  /** desconto (%) já aplicado aos preços */
  desconto?: number;
  hora?: string;
  vazio?: string;
  /** mídia coberta até tocar */
  spoiler?: boolean;
  /** sem encaminhar nem salvar */
  protegida?: boolean;
  /** segundos até a mídia sumir; os botões vão numa mensagem à parte */
  apagarEm?: number | null;
  /** emoji da animação ao chegar */
  efeito?: string | null;
  /** foto do bot (sem ela, a inicial do nome) */
  avatar?: ReactNode;
}) {
  const comVars = (t: string) => t.replace(/\{nome\}/g, "amor").replace(/\{plano\}/g, "VIP").replace(/\{valor\}/g, "R$ 19,90");
  const textoFinal = comVars(texto);
  const iniciais = botName.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 1).toUpperCase() || "B";
  const temConteudo = textoFinal.trim() || midia || audio || botoes.length || planos.length;

  return (
    <div className="overflow-hidden rounded-2xl border border-line-strong bg-[#0e1621] shadow-[var(--shadow-card)]">
      {/* barra do chat */}
      <div className="flex items-center gap-2.5 border-b border-black/30 bg-[#17212b] px-3.5 py-2.5">
        {avatar ?? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#e17076] to-[#c2477f] text-sm font-semibold text-white">
            {iniciais}
          </span>
        )}
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-white">{botName}</div>
          <div className="text-2xs text-[#6d7f8f]">bot</div>
        </div>
      </div>

      <div
        className="min-h-[260px] space-y-1.5 px-3 py-4"
        style={{
          backgroundImage:
            "radial-gradient(circle at 20% 20%, rgb(255 255 255 / 0.025) 0 1px, transparent 1px), radial-gradient(circle at 70% 60%, rgb(255 255 255 / 0.02) 0 1px, transparent 1px)",
          backgroundSize: "28px 28px, 36px 36px",
        }}
      >
        {!temConteudo ? (
          <p className="pt-24 text-center text-xs text-[#6d7f8f]">{vazio}</p>
        ) : (
          <div className="relative w-fit max-w-[min(88%,340px)]">
            {efeito ? (
              <span key={efeito} title="Animação ao chegar" className="absolute -right-3 -bottom-1 z-10 animate-bounce text-3xl [animation-iteration-count:3]">
                {efeito}
              </span>
            ) : null}
            <div className="overflow-hidden rounded-2xl rounded-bl-md bg-[#182533] text-[13.5px] leading-[1.4] text-[#e9edf0]">
              {midia ? <MidiaDoChat key={`${midia.id}-${!!spoiler}`} midia={midia} spoiler={spoiler} /> : null}
              {textoFinal.trim() ? (
                <div className="px-3 pt-2 pb-1 break-words whitespace-pre-wrap">{renderHtml(textoFinal)}</div>
              ) : null}
              <div className="flex items-center justify-end gap-2 px-3 pb-1.5 text-[10.5px] text-[#6d7f8f]">
                {midia && protegida ? <Lock className="h-3 w-3" aria-label="Conteúdo protegido" /> : null}
                {midia && apagarEm ? (
                  <span className="mr-auto inline-flex items-center gap-1 text-amber-300/90">
                    <Timer className="h-3 w-3" /> some em {apagarEm} s
                  </span>
                ) : null}
                {hora}
              </div>
            </div>
            {botoes.length && midia && apagarEm ? <div className="mt-1.5 w-fit rounded-2xl rounded-bl-md bg-[#182533] px-3 py-2 text-[13.5px]">👇</div> : null}
            {botoes.length ? (
              <div className="mt-1 grid gap-1">
                {botoes.map((b, i) => (
                  <div
                    key={i}
                    className="rounded-lg bg-[#182533]/80 px-3 py-2 text-center text-[13px] font-medium text-white backdrop-blur"
                  >
                    {b.texto || "Botão"}
                    {b.tipo === "url" ? <span className="ml-1 text-[#6d7f8f]">↗</span> : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {audio ? (
          <div className="flex max-w-[70%] items-center gap-2.5 rounded-2xl rounded-bl-md bg-[#182533] px-3 py-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#5288c1] text-white">
              <Mic className="h-4 w-4" />
            </span>
            <span className="h-1 flex-1 rounded-full bg-[#6d7f8f]/50" />
            <span className="text-2xs text-[#6d7f8f]">0:12</span>
          </div>
        ) : null}

        {planos.length ? (
          <div className="w-[min(88%,340px)] pt-1">
            <div className="rounded-2xl rounded-bl-md bg-[#182533] px-3 py-2 text-[13.5px] leading-[1.4] break-words whitespace-pre-wrap text-[#e9edf0]">
              {renderHtml(comVars(textoPlanos?.trim() || textoPlanosPadrao(desconto)))}
            </div>
            <div className="mt-1 grid gap-1">
              {planos.map((p, i) => (
                <div key={i} className="flex items-center justify-center gap-1.5 rounded-lg bg-[#182533]/80 px-3 py-2 text-[13px] font-medium text-white">
                  <span className="min-w-0 truncate">{p.nome}</span>
                  <span className="shrink-0 whitespace-nowrap">— {p.preco}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

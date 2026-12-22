"use client";

/** Prévia dos posts como aparecem dentro do canal no Telegram (tema escuro do app). */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, FileText, Film, ImageOff } from "lucide-react";
import { MidiaDoChat, renderHtml } from "@/components/telegram-preview";
import { montarPrevia, type BolhaPrevia, type MidiaPrevia } from "@/lib/previa-post";

export type PostPrevia = {
  key: string;
  texto: string;
  midias: MidiaPrevia[];
  botoes: { texto: string; url: string }[];
  textoBotoesAlbum?: string;
  botUsername?: string | null;
  /** "14:30" (ou "agora") */
  hora?: string;
  /** separador de dia, ex.: "22 de dezembro" */
  dia?: string;
  /** linha do painel embaixo do post (situação, Editar…) */
  rodape?: ReactNode;
};

/** Foto do canal ou, sem foto, a inicial do título. */
function FotoDoCanal({ canalId, titulo }: { canalId?: string; titulo: string }) {
  const [ok, setOk] = useState("");
  const inicial = titulo.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 1).toUpperCase() || "C";
  return (
    <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#e17076] to-[#c2477f] text-sm font-semibold text-white">
      {inicial}
      {canalId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={canalId}
          src={`/api/channels/${canalId}/photo`}
          alt=""
          onLoad={() => setOk(canalId)}
          className={`absolute inset-0 h-full w-full object-cover ${ok === canalId ? "" : "opacity-0"}`}
        />
      ) : null}
    </span>
  );
}

/** Só carrega a mídia quando o post chega perto da tela, para não baixar dezenas de vídeos de uma vez. */
function QuandoVisivel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visto, setVisto] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visto) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setVisto(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visto]);
  return <div ref={ref}>{visto ? children : <div className="h-56 bg-[#0f1923]" />}</div>;
}

function SemPrevia({ nome, tipo }: { nome: string; tipo: MidiaPrevia["tipo"] }) {
  const Icone = tipo === "video" ? Film : ImageOff;
  return (
    <div className="flex h-full min-h-32 w-full flex-col items-center justify-center gap-1.5 bg-[#0f1923] px-3 py-4 text-center text-2xs text-[#8a9bab]">
      <Icone className="h-6 w-6" strokeWidth={1.5} />
      <span className="max-w-full break-words">{nome}</span>
    </div>
  );
}

function Documento({ nome }: { nome: string }) {
  return (
    <div className="flex items-center gap-3 px-3 pt-2.5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#5288c1] text-white">
        <FileText className="h-5 w-5" />
      </span>
      <span className="min-w-0 truncate text-[13.5px] font-medium">{nome}</span>
    </div>
  );
}

function MidiaPorLink({ m }: { m: MidiaPrevia }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) return <SemPrevia nome="Não deu para abrir a mídia deste link" tipo={m.tipo} />;
  return m.tipo === "video" ? (
    <video src={m.url} autoPlay loop muted playsInline controls onError={() => setFalhou(true)} className="block max-h-[480px] w-full object-contain" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={m.url} alt="" onError={() => setFalhou(true)} className="block max-h-[480px] w-full object-contain" />
  );
}

/** Item do álbum: cortado para caber na grade, como no Telegram. */
function ItemDoAlbum({ m }: { m: MidiaPrevia }) {
  const [etapa, setEtapa] = useState<"midia" | "capa" | "sem">("midia");
  if (!m.id || etapa === "sem" || m.tipo === "indisponivel") return <SemPrevia nome={m.nome} tipo={m.tipo} />;
  const cls = "absolute inset-0 h-full w-full object-cover";
  if (m.tipo === "video" && etapa === "midia") {
    return <video src={`/api/media/${m.id}/preview`} autoPlay loop muted playsInline aria-label={m.nome} onError={() => setEtapa("capa")} className={cls} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/media/${m.id}/${m.tipo === "video" ? "miniatura" : "preview"}`}
      alt={m.nome}
      onError={() => setEtapa("sem")}
      className={cls}
    />
  );
}

function Midias({ midias }: { midias: MidiaPrevia[] }) {
  if (midias.every((m) => m.tipo === "document")) return midias.map((m, i) => <Documento key={i} nome={m.nome} />);
  if (midias.length === 1) {
    const m = midias[0];
    if (m.tipo === "indisponivel") return <SemPrevia nome={m.nome} tipo={m.tipo} />;
    return <QuandoVisivel>{m.url ? <MidiaPorLink key={m.url} m={m} /> : <MidiaDoChat key={m.id} midia={m} />}</QuandoVisivel>;
  }
  return (
    <QuandoVisivel>
      <div className="grid grid-cols-2 gap-0.5">
        {midias.map((m, i) => (
          <div
            key={m.id ?? i}
            className={`relative overflow-hidden bg-[#0f1923] ${i === 0 && midias.length % 2 ? "col-span-2 aspect-[16/10]" : "aspect-square"}`}
          >
            <ItemDoAlbum m={m} />
          </div>
        ))}
      </div>
    </QuandoVisivel>
  );
}

function Bolha({ b, hora }: { b: BolhaPrevia; hora?: string }) {
  const temLink = !b.midias.length && /https?:\/\/|t\.me\//i.test(b.texto);
  return (
    <div className={b.midias.length ? "w-[min(100%,340px)]" : "w-fit max-w-[min(100%,340px)] min-w-32"}>
      <div className="overflow-hidden rounded-2xl rounded-bl-md bg-[#182533] text-[13.5px] leading-[1.4] text-[#e9edf0]">
        {b.midias.length ? <Midias midias={b.midias} /> : null}
        {b.texto.trim() ? <div className="px-3 pt-2 pb-1 break-words whitespace-pre-wrap">{renderHtml(b.texto.trim())}</div> : null}
        {temLink ? (
          <div className="mx-3 my-1 rounded border-l-[3px] border-[#6ab3f3] bg-[#6ab3f3]/10 px-2 py-1.5 text-xs text-[#8a9bab]">
            Aqui o Telegram costuma mostrar o cartão do link
          </div>
        ) : null}
        {hora ? <div className="px-3 pb-1.5 text-right text-[10.5px] text-[#6d7f8f]">{hora}</div> : <div className="h-1.5" />}
      </div>
      {b.botoes.length ? (
        <div className="mt-1 grid gap-1">
          {b.botoes.map((x, i) => (
            <div key={i} title={x.url} className="relative rounded-lg bg-[#182533]/80 px-5 py-2 text-center text-[13px] font-medium break-words text-white">
              {x.texto || "Botão"}
              <ArrowUpRight className="absolute top-1 right-1 h-3 w-3 text-[#6d7f8f]" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TelegramCanal({
  canalId,
  titulo,
  posts,
  altura,
  vazio = "Escreva o texto ou escolha uma mídia para ver a prévia.",
}: {
  canalId?: string;
  titulo: string;
  /** do mais antigo para o mais novo */
  posts: PostPrevia[];
  /** altura máxima da conversa, com rolagem própria (abre no post mais novo) */
  altura?: string;
  vazio?: string;
}) {
  const chat = useRef<HTMLDivElement>(null);
  const conteudo = useRef<HTMLDivElement>(null);
  const ultimo = posts[posts.length - 1]?.key;
  const conversa = Boolean(altura) && posts.length > 1;
  // abre no post mais novo e continua nele enquanto as mídias carregam, até a pessoa rolar
  useEffect(() => {
    const el = chat.current;
    if (!conversa || !el || !conteudo.current) return;
    const descer = () => {
      el.scrollTop = el.scrollHeight;
    };
    descer();
    const ro = new ResizeObserver(descer);
    ro.observe(conteudo.current);
    const parar = () => ro.disconnect();
    el.addEventListener("wheel", parar, { passive: true });
    el.addEventListener("pointerdown", parar);
    return () => {
      parar();
      el.removeEventListener("wheel", parar);
      el.removeEventListener("pointerdown", parar);
    };
  }, [conversa, canalId, ultimo]);

  const prontos = posts.map((p) => ({ p, ...montarPrevia(p) }));
  const temAlgo = prontos.some((x) => x.bolhas.length);
  return (
    <div className="overflow-hidden rounded-2xl border border-line-strong bg-[#0e1621] shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2.5 border-b border-black/30 bg-[#17212b] px-3.5 py-2">
        <FotoDoCanal canalId={canalId} titulo={titulo} />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-white">{titulo}</div>
          <div className="text-2xs text-[#6d7f8f]">canal</div>
        </div>
      </div>
      <div
        ref={chat}
        className="overflow-y-auto px-3 py-4"
        style={{
          maxHeight: altura,
          backgroundImage:
            "radial-gradient(circle at 20% 20%, rgb(255 255 255 / 0.025) 0 1px, transparent 1px), radial-gradient(circle at 70% 60%, rgb(255 255 255 / 0.02) 0 1px, transparent 1px)",
          backgroundSize: "28px 28px, 36px 36px",
        }}
      >
        <div ref={conteudo} className="space-y-3">
        {!temAlgo ? <p className="py-10 text-center text-xs text-[#6d7f8f]">{vazio}</p> : null}
        {prontos.map(({ p, bolhas, aviso }, i) => (
          <div key={p.key} className="space-y-1.5">
            {p.dia && p.dia !== posts[i - 1]?.dia ? (
              <div className="mx-auto w-fit rounded-full bg-[#182533] px-3 py-0.5 text-2xs font-medium text-white">{p.dia}</div>
            ) : null}
            {bolhas.map((b, j) => (
              <Bolha key={j} b={b} hora={p.hora} />
            ))}
            {aviso ? <p className="text-xs text-amber-300">{aviso}</p> : null}
            {p.rodape}
          </div>
        ))}
        </div>
      </div>
    </div>
  );
}

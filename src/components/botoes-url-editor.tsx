"use client";

/** Editor de botões de URL (posts de canal e botões padrão do canal). Um botão por linha no Telegram. */
import { Plus, X } from "lucide-react";
import { Button, Input, Select } from "@/components/ui";

export type BotaoUrl = { texto: string; url: string };
export const MAX_BOTOES = 8;

/** Como o post usa botões: os padrão do canal, os próprios ou nenhum. */
export type ModoBotoes = "padrao" | "proprios" | "nenhum";
export type BotoesDoPost = { modo: ModoBotoes; lista: BotaoUrl[] };

/** Estado do formulário a partir do que a API devolve (null = padrão do canal). */
export function botoesDoPostDe(botoes: BotaoUrl[] | null | undefined): BotoesDoPost {
  if (botoes === null || botoes === undefined) return { modo: "padrao", lista: [] };
  if (!botoes.length) return { modo: "nenhum", lista: [] };
  return { modo: "proprios", lista: botoes };
}

/** Valor para a API: null = padrão do canal; [] = sem botões. */
export function botoesParaApi(b: BotoesDoPost): BotaoUrl[] | null {
  if (b.modo === "padrao") return null;
  if (b.modo === "nenhum") return [];
  return limparBotoes(b.lista);
}

/** Tira linhas vazias e espaços. */
export function limparBotoes(lista: BotaoUrl[]) {
  return lista.map((b) => ({ texto: b.texto.trim(), url: b.url.trim() })).filter((b) => b.texto || b.url);
}

/** Erro de preenchimento (ou null), para avisar antes de enviar. */
export function erroBotoes(lista: BotaoUrl[]) {
  const l = limparBotoes(lista);
  if (l.length > MAX_BOTOES) return `No máximo ${MAX_BOTOES} botões`;
  for (const [i, b] of l.entries()) {
    if (!b.texto) return `Botão ${i + 1}: falta o texto`;
    if (b.texto.length > 64) return `Botão ${i + 1}: texto passa de 64 caracteres`;
    if (!/^(https:\/\/|tg:\/\/)\S+$/i.test(b.url)) return `Botão ${i + 1}: o link precisa começar com https:// ou tg://`;
  }
  return null;
}

export function BotoesUrlEditor({ value, onChange }: { value: BotaoUrl[]; onChange: (v: BotaoUrl[]) => void }) {
  const set = (i: number, patch: Partial<BotaoUrl>) => onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  return (
    <div className="space-y-2">
      {value.map((b, i) => (
        <div key={i} className="flex gap-2">
          <Input
            aria-label={`Texto do botão ${i + 1}`}
            className="min-w-0 flex-1"
            maxLength={64}
            value={b.texto}
            onChange={(e) => set(i, { texto: e.target.value })}
            placeholder="🔥 Ver sem censura no VIP"
          />
          <Input
            aria-label={`Link do botão ${i + 1}`}
            className="min-w-0 flex-[1.3]"
            value={b.url}
            onChange={(e) => set(i, { url: e.target.value })}
            placeholder="https://t.me/seu_bot?start=previa"
          />
          <Button type="button" size="sm" variant="ghost" aria-label={`Remover botão ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      {value.length < MAX_BOTOES ? (
        <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...value, { texto: "", url: "" }])}>
          <Plus className="h-3.5 w-3.5" /> Adicionar botão
        </Button>
      ) : null}
    </div>
  );
}

/** Botões de um post: padrão do canal, próprios ou nenhum. */
export function BotoesDoPostEditor({
  value,
  onChange,
  padraoDoCanal,
}: {
  value: BotoesDoPost;
  onChange: (v: BotoesDoPost) => void;
  padraoDoCanal: BotaoUrl[];
}) {
  const erro = value.modo === "proprios" ? erroBotoes(value.lista) : null;
  return (
    <div className="space-y-2">
      <Select
        aria-label="Botões do post"
        value={value.modo}
        onChange={(e) => {
          const modo = e.target.value as ModoBotoes;
          const lista = modo === "proprios" && !value.lista.length ? [{ texto: "", url: "" }] : value.lista;
          onChange({ modo, lista });
        }}
      >
        <option value="padrao">
          Botões padrão do canal{padraoDoCanal.length ? ` (${padraoDoCanal.length})` : " (nenhum configurado)"}
        </option>
        <option value="proprios">Botões só deste post</option>
        <option value="nenhum">Sem botões</option>
      </Select>
      {value.modo === "proprios" ? (
        <BotoesUrlEditor value={value.lista} onChange={(lista) => onChange({ ...value, lista })} />
      ) : value.modo === "padrao" && padraoDoCanal.length ? (
        <p className="text-2xs text-fg-3">Sai com: {padraoDoCanal.map((b) => b.texto).join(" · ")}</p>
      ) : null}
      {erro ? <p className="text-2xs text-red-300">{erro}</p> : null}
      <p className="text-2xs text-fg-4">
        Um botão por linha, até {MAX_BOTOES}. Em álbum, os botões vão numa mensagem logo depois (o Telegram não aceita botão em álbum).
      </p>
    </div>
  );
}

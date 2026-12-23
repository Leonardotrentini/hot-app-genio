"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { confirmar, toast } from "@/components/feedback";
import { FileDrop } from "@/components/file-drop";
import { MAX_PRINTS } from "@/lib/radar/config";
import { api, avisarErro } from "./pecas";
import type { Ficha } from "./tipos";

/** Reduz o print para no máximo 2000 px no maior lado e converte para JPG antes de enviar. */
async function reduzir(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const escala = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * escala));
  canvas.height = Math.max(1, Math.round(bitmap.height * escala));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Navegador sem suporte a canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error("Falha ao converter a imagem"))), "image/jpeg", 0.85));
}

export function Prints({ op, onMudou }: { op: Ficha; onMudou: () => void }) {
  const [enviando, setEnviando] = useState(false);

  async function enviar(input: HTMLInputElement) {
    const arquivos = [...(input.files ?? [])];
    if (!arquivos.length) return;
    setEnviando(true);
    let ok = 0;
    try {
      for (const a of arquivos) {
        if (!a.type.startsWith("image/")) throw new Error(`${a.name} não é uma imagem`);
        const form = new FormData();
        form.append("file", await reduzir(a), "print.jpg");
        await api(`/api/radar/${op.id}/prints`, "POST", form);
        ok++;
      }
      toast.success(ok === 1 ? "Print enviado" : `${ok} prints enviados`);
    } catch (e) {
      avisarErro(e);
    }
    setEnviando(false);
    if (ok) onMudou();
  }

  async function remover(path: string) {
    if (!(await confirmar({ titulo: "Remover este print?", descricao: "A imagem é apagada de vez.", acao: "Remover", perigo: true }))) return;
    try {
      await api(`/api/radar/${op.id}/prints`, "DELETE", { path });
      onMudou();
    } catch (e) {
      avisarErro(e);
    }
  }

  return (
    <Card>
      <CardHeader title="Prints" description={`${op.prints.length} de ${MAX_PRINTS}. Só telas públicas, sem dados pessoais.`} />
      {op.prints.length ? (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {op.prints.map((p, i) => (
            <div key={p.path} className="relative">
              {p.url ? (
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={`Print ${i + 1}`} loading="lazy" className="aspect-[3/4] w-full rounded-lg border border-line object-cover" />
                </a>
              ) : (
                <div className="flex aspect-[3/4] items-center justify-center rounded-lg border border-line p-2 text-center text-xs text-fg-3">Imagem indisponível agora</div>
              )}
              <button
                type="button"
                aria-label={`Remover print ${i + 1}`}
                onClick={() => remover(p.path)}
                className="absolute top-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-lg bg-black/70 text-white hover:bg-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {op.prints.length < MAX_PRINTS ? (
        <FileDrop
          key={op.prints.length}
          compact
          multiple
          accept="image/jpeg,image/png,image/webp"
          label={enviando ? "Enviando..." : "Adicionar prints"}
          hint="JPG, PNG ou WEBP"
          disabled={enviando}
          onChange={(e) => void enviar(e.currentTarget)}
        />
      ) : null}
    </Card>
  );
}

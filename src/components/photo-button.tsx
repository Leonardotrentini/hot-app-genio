"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui";
import { confirmar } from "@/components/feedback";

/** Recorta no centro, reduz para size×size e converte para JPG (o Telegram exige JPG no perfil do bot). */
async function toSquareJpeg(file: File, size = 640): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;
  const out = Math.min(size, side);
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Navegador sem suporte a canvas");
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Falha ao converter"))), "image/jpeg", 0.9),
  );
}

type PhotoOpts = {
  endpoint: string;
  confirmText: string;
  onDone?: (message: string, ok: boolean) => void;
};

/**
 * Seletor de foto reutilizável: `open()` abre o explorador, mostra a prévia recortada e envia
 * para `endpoint` (POST multipart, campo "file"). Renderize `input` em qualquer lugar.
 */
export function usePhotoPicker({ endpoint, confirmText, onDone }: PhotoOpts) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function handle(file: File) {
    if (!file.type.startsWith("image/")) {
      onDone?.("Escolha uma imagem (JPG, PNG ou WEBP)", false);
      return;
    }
    setBusy(true);
    try {
      const jpeg = await toSquareJpeg(file);
      const preview = URL.createObjectURL(jpeg);
      const ok = await confirmar({
        titulo: "Usar esta foto?",
        descricao: (
          <span className="flex flex-col items-center gap-3 pt-2 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="" src={preview} className="h-36 w-36 rounded-full object-cover ring-1 ring-white/10" />
            <span>{confirmText}</span>
          </span>
        ),
        acao: "Usar esta foto",
      });
      URL.revokeObjectURL(preview);
      if (!ok) return;

      const form = new FormData();
      form.append("file", jpeg, "photo.jpg");
      const res = await fetch(endpoint, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onDone?.(data.error || "Falha ao trocar a foto", false);
        return;
      }
      onDone?.("Foto atualizada no Telegram", true);
    } catch (e) {
      onDone?.(e instanceof Error ? e.message : "Falha ao trocar a foto", false);
    } finally {
      setBusy(false);
    }
  }

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void handle(file);
      }}
    />
  );
  return { open: () => inputRef.current?.click(), input, busy };
}

/** Botão "Trocar foto" pronto. */
export function PhotoButton({ label = "Trocar foto", ...opts }: PhotoOpts & { label?: string }) {
  const p = usePhotoPicker(opts);
  return (
    <>
      {p.input}
      <Button type="button" variant="secondary" loading={p.busy} onClick={p.open}>
        {p.busy ? "Enviando" : label}
      </Button>
    </>
  );
}

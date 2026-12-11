"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui";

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

/**
 * Botão "Trocar foto": escolhe uma imagem, mostra a prévia e envia para `endpoint`
 * (POST multipart com o campo "file").
 */
export function PhotoButton({
  endpoint,
  label = "Trocar foto",
  confirmText,
  onDone,
}: {
  endpoint: string;
  label?: string;
  confirmText: string;
  onDone?: (message: string, ok: boolean) => void;
}) {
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
      const ok = await confirmWithPreview(preview, confirmText);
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
      onDone?.("Foto atualizada no Telegram ✅", true);
    } catch (e) {
      onDone?.(e instanceof Error ? e.message : "Falha ao trocar a foto", false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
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
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? "Enviando..." : label}
      </Button>
    </>
  );
}

/** Modal simples com a prévia recortada; resolve true em "Usar esta foto". */
function confirmWithPreview(src: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className =
      "fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4";
    overlay.innerHTML = `
      <div class="w-full max-w-xs rounded-2xl border border-white/10 bg-[#111a2e] p-5 text-center">
        <img alt="" class="mx-auto h-40 w-40 rounded-full object-cover" />
        <p class="mt-4 text-sm text-white/80"></p>
        <div class="mt-4 flex justify-center gap-2">
          <button data-act="no" class="rounded-lg bg-white/10 px-4 py-2 text-sm text-white hover:bg-white/15">Cancelar</button>
          <button data-act="yes" class="rounded-lg bg-[#9dff14] px-4 py-2 text-sm font-medium text-[#0b1220] hover:brightness-110">Usar esta foto</button>
        </div>
      </div>`;
    (overlay.querySelector("img") as HTMLImageElement).src = src;
    (overlay.querySelector("p") as HTMLParagraphElement).textContent = text;
    const done = (v: boolean) => {
      overlay.remove();
      resolve(v);
    };
    overlay.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).dataset.act;
      if (act === "yes") done(true);
      else if (act === "no" || e.target === overlay) done(false);
    });
    document.body.appendChild(overlay);
  });
}

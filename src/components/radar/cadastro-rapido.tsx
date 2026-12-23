"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, Label, Select } from "@/components/ui";
import { toast } from "@/components/feedback";
import { Sheet } from "@/components/overlays";
import { AVISO_DADOS, CONFIRMACAO, TIPO_LINK_LABEL, TIPOS_LINK, type TipoLink } from "@/lib/radar/config";
import { adivinharTipo } from "@/lib/radar/regras";
import { api, avisarErro, Duplicados } from "./pecas";

type Dup = { url: string; operacaoId: string; nome: string };

/** Nome, um link e a confirmação. O resto se completa na ficha. Monte só quando aberto. */
export function CadastroRapido({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const formId = useId();
  const [nome, setNome] = useState("");
  const [url, setUrl] = useState("");
  const [tipo, setTipo] = useState<TipoLink | "">("");
  const [ok, setOk] = useState(false);
  const [duplicados, setDuplicados] = useState<Dup[]>([]);
  const [salvando, setSalvando] = useState(false);

  async function conferir() {
    if (!url.trim()) return setDuplicados([]);
    try {
      setDuplicados((await api<{ duplicados: Dup[] }>(`/api/radar/links?url=${encodeURIComponent(url)}`)).duplicados);
    } catch {
      setDuplicados([]); // link inválido: o erro aparece ao salvar
    }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const d = await api<{ id: string; duplicados: Dup[] }>("/api/radar", "POST", {
        nome,
        links: [{ tipo: tipo || "OUTRO", url }],
        confirmacao: ok,
      });
      toast.success("Operação cadastrada", {
        descricao: d.duplicados.length ? `O link também está em ${d.duplicados.map((x) => x.nome).join(", ")}.` : "Complete o resto na ficha.",
      });
      router.push(`/radar/${d.id}`);
    } catch (err) {
      avisarErro(err);
      setSalvando(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Nova operação"
      description="Só o essencial. O resto você completa depois."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando} disabled={!nome.trim() || !url.trim() || !ok}>
            Cadastrar
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-4">
        <div>
          <Label>Nome artístico</Label>
          <Input aria-label="Nome artístico" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} required autoFocus />
        </div>
        <div>
          <Label>Link</Label>
          <Input
            aria-label="Link"
            value={url}
            inputMode="url"
            autoCapitalize="none"
            placeholder="https://instagram.com/perfil"
            onChange={(e) => {
              setUrl(e.target.value);
              const t = adivinharTipo(e.target.value);
              if (t) setTipo(t);
            }}
            onBlur={conferir}
            required
          />
        </div>
        <div>
          <Label>Tipo do link</Label>
          <Select aria-label="Tipo do link" value={tipo} onChange={(e) => setTipo(e.target.value as TipoLink)} required>
            <option value="" disabled>
              Escolha
            </option>
            {TIPOS_LINK.map((t) => (
              <option key={t} value={t}>
                {TIPO_LINK_LABEL[t]}
              </option>
            ))}
          </Select>
        </div>
        <Duplicados lista={duplicados} />
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line-strong p-3 text-sm text-fg">
          <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
          {CONFIRMACAO}
        </label>
        <p className="text-xs text-fg-3">{AVISO_DADOS}</p>
      </form>
    </Sheet>
  );
}

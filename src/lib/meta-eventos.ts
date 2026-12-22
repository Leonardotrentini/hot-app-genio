/** Eventos padrão do Meta: aparecem direto na lista do anúncio. Outros nomes só com conversão personalizada. */
const PADRAO = new Set([
  "AddPaymentInfo", "AddToCart", "AddToWishlist", "CompleteRegistration", "Contact", "CustomizeProduct", "Donate", "FindLocation",
  "InitiateCheckout", "Lead", "Purchase", "Schedule", "Search", "StartTrial", "SubmitApplication", "Subscribe", "ViewContent",
]);
export const eventoPadrao = (nome: string) => PADRAO.has(nome);

/** Traduz a recusa do Meta para o que a pessoa precisa fazer. */
export function explicarErroMeta(resposta: string | null | undefined) {
  let e: { code?: number; error_subcode?: number; message?: string; error_user_msg?: string } | undefined;
  try {
    e = JSON.parse(resposta || "").error;
  } catch {
    // resposta cortada ou erro de rede
  }
  const code = e?.code ?? Number(/"code":(\d+)/.exec(resposta || "")?.[1]);
  const sub = e?.error_subcode ?? Number(/"error_subcode":(\d+)/.exec(resposta || "")?.[1]);
  if (code === 190) return "O token venceu ou foi revogado. Gere outro no Gerenciador de Eventos e cole em Editar.";
  if (code === 100 && sub === 33) return "Este token não tem acesso a este pixel. Gere o token dentro do próprio pixel (Configurações → API de Conversões) e cole em Editar.";
  if (code === 200 || code === 10) return "O token não tem permissão para enviar eventos. Gere outro dentro do próprio pixel.";
  return (e?.error_user_msg || e?.message || resposta || "O Meta não respondeu.").slice(0, 200);
}

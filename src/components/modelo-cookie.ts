/** Cookie do filtro de modelo (o mesmo nome que src/lib/modelos.ts lê nas APIs). Só no browser. */
export const MODELO_COOKIE_NAME = "hot_modelo";

export function lerModeloCookie() {
  if (typeof document === "undefined") return "";
  const part = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${MODELO_COOKIE_NAME}=`));
  return part ? decodeURIComponent(part.slice(MODELO_COOKIE_NAME.length + 1)) : "";
}

export function salvarModeloCookie(v: string) {
  document.cookie = v
    ? `${MODELO_COOKIE_NAME}=${encodeURIComponent(v)}; path=/; max-age=31536000; samesite=lax`
    : `${MODELO_COOKIE_NAME}=; path=/; max-age=0; samesite=lax`;
}

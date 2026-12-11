/** Etapa natural de cada tipo de oferta (antes todo mundo ia como "initial"). */
export function defaultStageFor(type: string) {
  return type === "downsell" ? "downsell" : type === "upsell" ? "upsell" : type === "renewal" ? "renewal" : "initial";
}

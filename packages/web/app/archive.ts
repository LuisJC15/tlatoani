import "server-only";
import { forecast, type Moment } from "./round";

// Ronda 002. Solo metadatos públicos cotejados con devnet y la sesión 009.
// Sin credenciales, sales, primer porcentaje ni conexión a la base.
const receipts = [
  {
    title: "Mercado creado", icon: "plus", at: "20:57:43", slot: 537433669,
    signature: "35KBAACVXehNR4wqbmvMefpq8D3KDP3aBBw4rYB8Wo8rcEyy1LV6ZRAuf84vtjxKbLfLSNXCYNM9wHsescLxFux4",
    note: "Se registraron la hora de cierre y la huella de las condiciones del mercado.",
  },
  {
    title: "Primer pronóstico", icon: "bars", at: "20:57:46", slot: 537433680,
    signature: "Z4m51qVrj8p3ubAZe7W8BuAuV36YjYUo3tTruUUrBhcK3ZXpjuoYc7yLE4BiUBc2XFiUcHa8yprfEXDKnuBj1Jz",
    note: "Se registró la huella del primer pronóstico. Su valor quedó oculto al ser reemplazado.",
  },
  {
    title: "Revisión 2", icon: "edit", at: "20:57:48", slot: 537433689,
    signature: "5mJWVMH3qncPqq1uCtX1QaUTma2yv3S6xo23sckkUQuHFoJBXQrX5yduXhkrbBTQrD5xLy1mUTck8v1h7SE5AYxt",
    note: "El agente sustituyó el compromiso inicial antes del cierre. Esta fue la última revisión confirmada.",
  },
] as const;
const closure = {
  title: "Cierre del mercado", icon: "flag", at: "20:59:21",
  note: "El programa rechazó una tercera revisión en simulación (MarketLocked, 6004). No se envió ninguna transacción.",
} as const;

export function readArchive(moment: Moment) {
  // La cifra procede del generador sintético de scripts/round.mjs.
  // El comprobante registra apertura y coincidencia del hash para la revisión 2.
  const opening = moment === "after" ? { revision: 2, verified: true, bps: 6700 } : null;
  return {
    number: "002", question: "¿Superará 50 el indicador sintético?",
    date: "2026-12-26", closes: closure.at, revision: 2,
    forecast: forecast(moment, 2, opening),
    history: moment === "after" ? [...receipts, closure] : [...receipts],
    last: receipts[2],
    hash: "9f271cebc00ad6c265515df7132785af1cec3c7386ccd408d4ac96d62c5fee58",
  };
}

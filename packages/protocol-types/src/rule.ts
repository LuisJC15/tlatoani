import type { ResolutionSpec } from "./market.ts";

/** Número decimal sin floats: valor = value / 10^scale. */
export type Decimal = { value: number; scale: number };

const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d+))?$/;
const MAX_SCALE = 18;

/**
 * Convierte texto decimal ("20.31") a entero + escala ({ value: 2031, scale: 2 }).
 * Acepta solo formas simples: sin exponente, sin "+", sin espacios.
 */
export function parseDecimalString(text: string): Decimal {
  const m = DECIMAL_RE.exec(text);
  if (!m) throw new TypeError(`número decimal inválido: "${text}"`);
  const [, signo = "", entero = "", fraccion = ""] = m;
  if (fraccion.length > MAX_SCALE) {
    throw new RangeError(`máximo ${MAX_SCALE} decimales: "${text}"`);
  }
  const value = Number(`${signo}${entero}${fraccion}`);
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`valor fuera del rango seguro: "${text}"`);
  }
  return { value, scale: fraccion.length };
}

/**
 * Decide si el resultado es "sí" comparando el valor observado con el umbral
 * de la especificación. Multiplica en cruz con BigInt, así que es exacto:
 *   observado/10^so  <op>  umbral/10^st   <=>   obs*10^st  <op>  umbral*10^so
 */
export function evaluateRule(
  spec: Pick<ResolutionSpec, "comparison" | "threshold" | "scale">,
  observed: Decimal,
): boolean {
  if (
    !Number.isSafeInteger(observed.value) ||
    !Number.isInteger(observed.scale) ||
    observed.scale < 0 ||
    observed.scale > MAX_SCALE
  ) {
    throw new RangeError("valor observado inválido");
  }
  const izquierda = BigInt(observed.value) * 10n ** BigInt(spec.scale);
  const derecha = BigInt(spec.threshold) * 10n ** BigInt(observed.scale);
  switch (spec.comparison) {
    case "gt":
      return izquierda > derecha;
    case "gte":
      return izquierda >= derecha;
    case "lt":
      return izquierda < derecha;
    case "lte":
      return izquierda <= derecha;
  }
}

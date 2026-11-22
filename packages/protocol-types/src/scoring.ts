/** Probabilidad en puntos base: entero entre 1 y 9999 (7000 = 70%). */
export type Bps = number;

/**
 * Brier score de un pronóstico binario: (p - o)^2.
 * 0 es perfecto, 0.25 equivale a decir siempre 50%, 1 es el peor caso.
 */
export function brierScore(pYesBps: Bps, outcomeYes: boolean): number {
  if (!Number.isInteger(pYesBps) || pYesBps < 1 || pYesBps > 9999) {
    throw new RangeError(
      `pYesBps debe ser entero entre 1 y 9999, recibido: ${pYesBps}`,
    );
  }
  const p = pYesBps / 10_000;
  const o = outcomeYes ? 1 : 0;
  return (p - o) ** 2;
}

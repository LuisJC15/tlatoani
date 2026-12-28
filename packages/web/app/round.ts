export type Moment = "before" | "after";
type Opening = { revision: number; verified: boolean; bps: number };
export type Forecast = { state: "hidden" } | { state: "revealed"; bps: number };

// El momento limita lo visible en un archivo ya cerrado. Nunca habilita una apertura.
export function forecast(moment: Moment, latest: number, proof: Opening | null): Forecast {
  if (moment !== "after" || proof?.verified !== true || proof.revision !== latest ||
      !Number.isInteger(proof.bps) || proof.bps < 1 || proof.bps > 9999) {
    return { state: "hidden" };
  }
  return { state: "revealed", bps: proof.bps };
}

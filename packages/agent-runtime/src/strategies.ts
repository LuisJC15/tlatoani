import type { AgentConfig, PredictionPayload } from "@tlatoani/protocol-types";
import type { SyntheticSnapshot } from "./index.ts";

type Config = Extract<AgentConfig, { template: "deterministic_v1" }>;
type Series = ReadonlyArray<Readonly<SyntheticSnapshot["observations"][number]>>;
type Estimate = Pick<PredictionPayload, "p_yes_bps" | "rationale">;

// BigInt mantiene exactas las sumas y trunca cada señal hacia cero en ambos sentidos.
const abs = (n: bigint) => n < 0n ? -n : n;

function ocelote(points: Series): number {
  const first = BigInt(points[0]!.price_units);
  let previous = first;
  let path = 0n;
  let lastChange = 0n;
  for (let i = 1; i < points.length; i++) {
    const price = BigInt(points[i]!.price_units);
    lastChange = price - previous;
    path += abs(lastChange);
    previous = price;
  }
  if (path === 0n) return 5000;

  // Desplazamiento neto sobre recorrido y último cambio frente al paso medio.
  const trend = 1200n * (previous - first) / path;
  const impulse = lastChange * BigInt(points.length - 1);
  const momentum = 800n * impulse / (path + abs(impulse));
  return Number(5000n + trend + momentum);
}

function quetzal(points: Series): number {
  const last = points[points.length - 1]!;
  const price = BigInt(last.price_units);
  const volume = BigInt(last.volume_units);
  let low = price;
  let high = price;
  let priorPrices = 0n;
  let priorVolumes = 0n;
  for (let i = 0; i < points.length - 1; i++) {
    const point = points[i]!;
    const p = BigInt(point.price_units);
    priorPrices += p;
    priorVolumes += BigInt(point.volume_units);
    if (p < low) low = p;
    if (p > high) high = p;
  }
  if (high === low || priorVolumes === 0n || volume === 0n) return 5000;

  // (media anterior − precio) / rango × volumen / (volumen + media anterior de volumen).
  const n = BigInt(points.length - 1);
  const reversal = 2000n * (priorPrices - n * price) * volume
    / ((high - low) * (n * volume + priorVolumes));
  return Number(5000n + reversal);
}

export function evaluate(config: Config, points: Series): Estimate {
  if (config.model_id === "fixture_constant_v1") {
    return { p_yes_bps: config.p_yes_bps, rationale: "Ejemplo sintético de probabilidad constante." };
  }
  if (points.length < 2) throw new RangeError("Se requieren al menos dos observaciones");
  switch (config.model_id) {
    case "ocelote_v1":
      return { p_yes_bps: ocelote(points), rationale: "Simulación de tendencia e impulso." };
    case "quetzal_v1":
      return { p_yes_bps: quetzal(points), rationale: "Simulación de reversión con volumen relativo." };
  }
}

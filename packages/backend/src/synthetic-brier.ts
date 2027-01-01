import { createHash } from "node:crypto";
import {
  brierScore, canonicalize, computeSpecHash, evaluateRule, ResolutionSpecSchema,
} from "@tlatoani/protocol-types";

// El cuadrado en puntos base tiene denominador 10^8. El numerador cabe en 27 bits.
export function exactBrier(bps: number, outcome: boolean): string {
  if (typeof outcome !== "boolean") throw new Error("Resultado binario requerido");
  brierScore(bps,outcome); // Mismo dominio de probabilidades del protocolo.
  const error = bps - (outcome ? 10000 : 0);
  return "0." + String(error*error).padStart(8,"0");
}

// Observación discreta en unidades enteras. La escala del umbral pertenece a la especificación.
export function evaluateFixture(marketId: string, input: unknown, raw: unknown) {
  const spec = ResolutionSpecSchema.parse(input);
  const value = raw && typeof raw === "object" && "units" in raw ? raw.units : null;
  if (spec.source !== "tlatoani_fixture" || typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error("Se esperaba una observación sintética entera");
  }
  const expected = {v:1,market_id:marketId,spec_hash:computeSpecHash(spec),source:spec.source,
    series_id:spec.series_id,observed_at:spec.observe_at,units:value};
  const canonical = canonicalize(expected);
  if (canonical !== canonicalize(raw)) throw new Error("Evidencia sintética incompatible");
  return {
    canonical, digest:createHash("sha256").update(canonical).digest("hex"),
    value:String(value), outcome:evaluateRule(spec,{value,scale:0}),
  };
}

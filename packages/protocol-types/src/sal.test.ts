import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeCommitment } from "./commitment";
import type { PredictionPayload } from "./prediction";

const base: PredictionPayload = {
  v: 1,
  agent_id: "11111111-1111-4111-8111-111111111111",
  market_id: "22222222-2222-4222-8222-222222222222",
  revision: 1,
  p_yes_bps: 7342,
  agent_version: 1,
  config_hash: "ab".repeat(32),
  rationale: "",
};

const SIN_SAL = "00".repeat(32);

/**
 * El atacante ve el hash publicado y conoce todo salvo la probabilidad
 * (y la sal). Prueba las 9999 posibilidades y compara.
 */
function adivinar(publicado: string, salQueSupone: string): number | null {
  for (let p = 1; p <= 9999; p++) {
    const candidato = computeCommitment({ ...base, p_yes_bps: p }, salQueSupone);
    if (candidato === publicado) return p;
  }
  return null;
}

describe("por qué existe la sal", () => {
  it("sin sal secreta, el atacante recupera la probabilidad", () => {
    const publicado = computeCommitment(base, SIN_SAL);
    expect(adivinar(publicado, SIN_SAL)).toBe(7342);
  });

  it("con sal aleatoria secreta, el mismo ataque falla", () => {
    const salSecreta = randomBytes(32).toString("hex");
    const publicado = computeCommitment(base, salSecreta);
    expect(adivinar(publicado, SIN_SAL)).toBeNull();
  });
});

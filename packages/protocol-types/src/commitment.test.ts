import { describe, expect, it } from "vitest";
import { canonicalJson, computeCommitment } from "./commitment";
import type { PredictionPayload } from "./prediction";

const payload: PredictionPayload = {
  v: 1,
  agent_id: "11111111-1111-4111-8111-111111111111",
  market_id: "22222222-2222-4222-8222-222222222222",
  revision: 1,
  p_yes_bps: 7000,
  agent_version: 1,
  config_hash: "ab".repeat(32),
  rationale: "Probable lluvia según el pronóstico",
};

const salt = "01".repeat(32);

// Calculado de forma independiente en Python con el mismo formato.
const EXPECTED_JSON = `{"agent_id":"11111111-1111-4111-8111-111111111111","agent_version":1,"config_hash":"abababababababababababababababababababababababababababababababab","market_id":"22222222-2222-4222-8222-222222222222","p_yes_bps":7000,"rationale":"Probable lluvia según el pronóstico","revision":1,"v":1}`;
const EXPECTED_HASH =
  "31a5af10ad02bcaf6c337a68cfd885d5cefe7e7c921a331c06e8cbb8f4e33d59";

describe("canonicalJson", () => {
  it("ordena las claves y no deja espacios", () => {
    expect(canonicalJson(payload)).toBe(EXPECTED_JSON);
  });

  it("da lo mismo sin importar el orden original de las claves", () => {
    const reordenado: PredictionPayload = {
      rationale: payload.rationale,
      v: payload.v,
      revision: payload.revision,
      p_yes_bps: payload.p_yes_bps,
      market_id: payload.market_id,
      config_hash: payload.config_hash,
      agent_version: payload.agent_version,
      agent_id: payload.agent_id,
    };
    expect(canonicalJson(reordenado)).toBe(EXPECTED_JSON);
  });
});

describe("computeCommitment", () => {
  it("coincide con el valor de referencia calculado en Python", () => {
    expect(computeCommitment(payload, salt)).toBe(EXPECTED_HASH);
  });

  it("cambia si cambia la probabilidad", () => {
    const otro = computeCommitment({ ...payload, p_yes_bps: 7001 }, salt);
    expect(otro).not.toBe(EXPECTED_HASH);
  });

  it("cambia si cambia la sal", () => {
    const otro = computeCommitment(payload, "02".repeat(32));
    expect(otro).not.toBe(EXPECTED_HASH);
  });

  it("rechaza probabilidades fuera de 1..9999", () => {
    expect(() => computeCommitment({ ...payload, p_yes_bps: 0 }, salt)).toThrow();
    expect(() => computeCommitment({ ...payload, p_yes_bps: 10000 }, salt)).toThrow();
  });

  it("rechaza campos extra", () => {
    expect(() => computeCommitment({ ...payload, extra: 1 }, salt)).toThrow();
  });

  it("rechaza una sal que no sea de 32 bytes en hex", () => {
    expect(() => computeCommitment(payload, "abcd")).toThrow(RangeError);
  });
});

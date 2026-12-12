import { describe, expect, it } from "vitest";
import { ResolutionSchema } from "./resolution";

// Fixture propio: este archivo no depende de resolution.test.ts.
const resuelta = {
  id: "77777777-7777-4777-8777-777777777777",
  market_id: "66666666-6666-4666-8666-666666666666",
  attempt: 1,
  status: "resolved",
  outcome_yes: true,
  observed_value: "20.31",
  source: "banxico_sie",
  source_url: "https://www.banxico.org.mx/SieAPIRest/service/v1/",
  fetched_at: "2026-12-01T20:00:05Z",
  raw_payload_sha256: "ab".repeat(32),
  resolver_version: "resolver@0.1.0",
  void_reason: null,
  supersedes_attempt: null,
  correction_reason: null,
  onchain_tx: null,
  created_at: "2026-12-01T20:00:06Z",
};

const correccion = {
  ...resuelta,
  attempt: 2,
  outcome_yes: false,
  observed_value: "19.00",
  supersedes_attempt: 1,
  correction_reason: "La fuente publicó una fe de erratas",
};

const valida = (v: unknown) => ResolutionSchema.safeParse(v).success;

describe("correcciones de resoluciones", () => {
  it("acepta una resolución normal y una corrección que declara qué intento corrige y por qué", () => {
    expect(valida(resuelta)).toBe(true);
    expect(valida(correccion)).toBe(true);
  });

  it("rechaza una corrección sin motivo, o un motivo sin intento corregido", () => {
    expect(valida({ ...correccion, correction_reason: null })).toBe(false);
    expect(valida({ ...resuelta, correction_reason: "x" })).toBe(false);
  });

  it("rechaza corregir un intento igual o posterior", () => {
    expect(valida({ ...correccion, supersedes_attempt: 2 })).toBe(false);
    expect(valida({ ...correccion, supersedes_attempt: 3 })).toBe(false);
  });

  it("rechaza que un intento fallido corrija otro", () => {
    const fallido = { ...correccion, status: "failed", outcome_yes: null, observed_value: null };
    expect(valida(fallido)).toBe(false);
  });

  it("ya no existe la marca is_final", () => {
    expect(valida({ ...resuelta, is_final: true })).toBe(false);
  });
});

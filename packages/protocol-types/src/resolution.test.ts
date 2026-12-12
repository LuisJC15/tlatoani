import { describe, expect, it } from "vitest";
import { ResolutionSchema } from "./resolution";

const resolved = {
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

const voided = {
  ...resolved,
  status: "voided",
  outcome_yes: null,
  observed_value: null,
  raw_payload_sha256: null,
  void_reason: "La fuente no publicó el dato en 48 horas",
};

describe("ResolutionSchema", () => {
  it("acepta una resolución válida", () => {
    expect(ResolutionSchema.safeParse(resolved).success).toBe(true);
  });

  it("acepta una anulación con motivo y sin resultado", () => {
    expect(ResolutionSchema.safeParse(voided).success).toBe(true);
  });

  it("rechaza 'resolved' sin resultado, y resultado sin 'resolved'", () => {
    expect(ResolutionSchema.safeParse({ ...resolved, outcome_yes: null }).success).toBe(false);
    expect(ResolutionSchema.safeParse({ ...voided, outcome_yes: true }).success).toBe(false);
  });

  it("rechaza 'resolved' sin valor observado", () => {
    expect(ResolutionSchema.safeParse({ ...resolved, observed_value: null }).success).toBe(false);
  });

  it("rechaza una anulación sin motivo", () => {
    expect(ResolutionSchema.safeParse({ ...voided, void_reason: null }).success).toBe(false);
  });

  it("acepta un intento fallido sin outcome ni corrección", () => {
    const fallido = {
      ...voided,
      status: "failed",
      void_reason: null,
      supersedes_attempt: null,
      correction_reason: null,
    };
    expect(ResolutionSchema.safeParse(fallido).success).toBe(true);
  });

  it("acepta correcciones completas y rechaza pares incompletos o futuros", () => {
    const correccion = {
      ...resolved,
      attempt: 2,
      supersedes_attempt: 1,
      correction_reason: "Fe de erratas de la fuente",
    };
    expect(ResolutionSchema.safeParse(correccion).success).toBe(true);
    expect(
      ResolutionSchema.safeParse({ ...correccion, correction_reason: null }).success,
    ).toBe(false);
    expect(
      ResolutionSchema.safeParse({ ...correccion, supersedes_attempt: 2 }).success,
    ).toBe(false);
    expect(
      ResolutionSchema.safeParse({ ...correccion, status: "failed" }).success,
    ).toBe(false);
  });

  it("rechaza valores observados mal formados, estados desconocidos y campos extra", () => {
    expect(ResolutionSchema.safeParse({ ...resolved, observed_value: "1e5" }).success).toBe(false);
    expect(ResolutionSchema.safeParse({ ...resolved, status: "quizas" }).success).toBe(false);
    expect(ResolutionSchema.safeParse({ ...resolved, extra: 1 }).success).toBe(false);
  });
});

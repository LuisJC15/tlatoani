import { describe, expect, it } from "vitest";
import { SeasonSchema, computeRulesHash } from "./season";

const rules = {
  scoring: "brier_v1",
  missing_p_yes_bps: 5000,
  allowed_models: ["claude-haiku-5-5"],
};

// Calculado de forma independiente en Python con el mismo formato.
const EXPECTED_RULES_HASH =
  "58870fdbb2d9f31704eb008c54d3b68d36ced9e660f7de19375500f800efccd6";

const season = {
  id: "55555555-5555-4555-8555-555555555555",
  slug: "temporada-0",
  name: "Temporada 0",
  status: "draft",
  starts_at: "2026-12-01T00:00:00Z",
  ends_at: "2027-01-31T00:00:00Z",
  min_predictions: 20,
  max_agents_per_owner: 3,
  rules,
  rules_hash: EXPECTED_RULES_HASH,
  created_at: "2026-11-22T12:00:00Z",
};

describe("computeRulesHash", () => {
  it("coincide con el valor de referencia calculado en Python", () => {
    expect(computeRulesHash(rules)).toBe(EXPECTED_RULES_HASH);
  });

  it("normaliza allowed_models (sin repetidos, ordenado, vacío por defecto)", () => {
    const a = { ...rules, allowed_models: ["b-model", "a-model", "b-model"] };
    const b = { ...rules, allowed_models: ["a-model", "b-model"] };
    expect(computeRulesHash(a)).toBe(computeRulesHash(b));
    const { allowed_models: _omitido, ...sinModelos } = rules;
    expect(computeRulesHash(sinModelos)).toBe(
      computeRulesHash({ ...sinModelos, allowed_models: [] }),
    );
  });

  it("rechaza reglas inválidas", () => {
    expect(() => computeRulesHash({ ...rules, missing_p_yes_bps: 0 })).toThrow();
    expect(() => computeRulesHash({ ...rules, scoring: "otro" })).toThrow();
  });
});

describe("SeasonSchema", () => {
  it("acepta una temporada válida", () => {
    expect(SeasonSchema.safeParse(season).success).toBe(true);
  });

  it("rechaza una temporada que termina antes de empezar", () => {
    const mal = { ...season, ends_at: "2026-11-01T00:00:00Z" };
    expect(SeasonSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza si rules_hash no coincide con las reglas", () => {
    const mal = { ...season, rules_hash: "00".repeat(32) };
    expect(SeasonSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza slugs inválidos y fechas con zona horaria distinta de UTC", () => {
    expect(SeasonSchema.safeParse({ ...season, slug: "Temporada 0" }).success).toBe(false);
    expect(
      SeasonSchema.safeParse({ ...season, starts_at: "2026-12-01T00:00:00-06:00" }).success,
    ).toBe(false);
  });
});

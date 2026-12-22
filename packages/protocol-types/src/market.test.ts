import { describe, expect, it } from "vitest";
import { MarketSchema, computeSpecHash } from "./market";

// Ejemplo ilustrativo: la elección real de fuentes se decide más adelante.
const spec = {
  source: "banxico_sie",
  series_id: "SF43718",
  observe_at: "2026-12-01T18:00:00Z",
  comparison: "gt",
  threshold: 201234,
  scale: 4,
  void_after_hours: 48,
};

// Calculado de forma independiente en Python con el mismo formato.
const EXPECTED_SPEC_HASH =
  "3881eaf27315f761f265bdabb598963685d906047fcb6ffdbcf58246b40a4e96";

const market = {
  id: "66666666-6666-4666-8666-666666666666",
  season_id: "55555555-5555-4555-8555-555555555555",
  question: "¿El tipo de cambio USD/MXN del 1 de diciembre de 2026 será mayor a 20.1234?",
  description: null,
  category: "macro",
  opens_at: "2026-11-25T00:00:00Z",
  locks_at: "2026-11-30T23:59:00Z",
  resolves_at: "2026-12-01T20:00:00Z",
  resolution_spec: spec,
  spec_hash: EXPECTED_SPEC_HASH,
  status: "draft",
  created_at: "2026-11-22T12:00:00Z",
};

describe("computeSpecHash", () => {
  it("coincide con el valor de referencia calculado en Python", () => {
    expect(computeSpecHash(spec)).toBe(EXPECTED_SPEC_HASH);
  });

  it("cambia si cambia el umbral", () => {
    expect(computeSpecHash({ ...spec, threshold: 201235 })).not.toBe(EXPECTED_SPEC_HASH);
  });

  it("rechaza especificaciones inválidas", () => {
    expect(() => computeSpecHash({ ...spec, comparison: "casi" })).toThrow();
    expect(() => computeSpecHash({ ...spec, threshold: 20.1234 })).toThrow();
    expect(() => computeSpecHash({ ...spec, scale: 40 })).toThrow();
  });
});

describe("MarketSchema", () => {
  it("acepta un mercado válido", () => {
    expect(MarketSchema.safeParse(market).success).toBe(true);
  });

  it("rechaza si las predicciones cierran después del momento observado", () => {
    // Cerrar a las 19:00 cuando el dato se observa a las 18:00 permitiría
    // predecir con el resultado ya conocido.
    const mal = { ...market, locks_at: "2026-12-01T19:00:00Z" };
    expect(MarketSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza si abre después de cerrar", () => {
    const mal = { ...market, opens_at: "2026-12-02T00:00:00Z" };
    expect(MarketSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza si resolves_at es anterior al momento observado", () => {
    const mal = { ...market, resolves_at: "2026-12-01T17:00:00Z" };
    expect(MarketSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza si spec_hash no coincide con la especificación", () => {
    const mal = { ...market, spec_hash: "00".repeat(32) };
    expect(MarketSchema.safeParse(mal).success).toBe(false);
  });

  it("rechaza categorías y estados desconocidos", () => {
    expect(MarketSchema.safeParse({ ...market, category: "magia" }).success).toBe(false);
    expect(MarketSchema.safeParse({ ...market, status: "quizas" }).success).toBe(false);
  });
});

it("exige segundos enteros para los tiempos del programa", () => {
  expect(MarketSchema.safeParse({ ...market, locks_at: "2026-11-30T23:59:00.500Z" }).success).toBe(false);
  expect(() => computeSpecHash({ ...spec, observe_at: "2026-12-01T18:00:00.500Z" })).toThrow();
});

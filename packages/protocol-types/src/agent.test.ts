import { describe, expect, it } from "vitest";
import {
  AgentConfigSchema,
  AgentNameSchema,
  AgentSchema,
  AgentVersionSchema,
  computeConfigHash,
} from "./agent";

const config = {
  template: "forecaster_v1",
  model_id: "claude-haiku-5-5",
  instructions: "Eres un pronosticador cuidadoso. Responde con una probabilidad.",
  max_llm_calls_per_prediction: 1,
  tools: ["market_data", "web_search"],
};

// Calculado de forma independiente en Python con el mismo formato.
const EXPECTED_CONFIG_HASH =
  "6217e02f17d810cd54e22c104122381f761f04a335bf0fd23688d26c223c84dd";

const agent = {
  id: "11111111-1111-4111-8111-111111111111",
  owner_id: "33333333-3333-4333-8333-333333333333",
  name: "oraculo-1",
  description: null,
  status: "active",
  current_version: 1,
  daily_budget_micro_usd: 500000,
  onchain_pubkey: null,
  created_at: "2026-11-22T12:00:00Z",
};

describe("AgentNameSchema", () => {
  it("acepta nombres válidos", () => {
    for (const ok of ["oraculo-1", "Delta_7", "abc"]) {
      expect(AgentNameSchema.safeParse(ok).success).toBe(true);
    }
  });

  it("rechaza nombres cortos, con espacios o que empiezan con guion", () => {
    for (const mal of ["ab", "con espacios", "-empieza", "a".repeat(33)]) {
      expect(AgentNameSchema.safeParse(mal).success).toBe(false);
    }
  });
});

describe("AgentSchema", () => {
  it("acepta un agente válido", () => {
    expect(AgentSchema.safeParse(agent).success).toBe(true);
  });

  it("rechaza presupuesto negativo", () => {
    expect(AgentSchema.safeParse({ ...agent, daily_budget_micro_usd: -1 }).success).toBe(false);
  });

  it("rechaza estados desconocidos y campos extra", () => {
    expect(AgentSchema.safeParse({ ...agent, status: "dios" }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...agent, extra: 1 }).success).toBe(false);
  });

  it("rechaza fechas que no son ISO", () => {
    expect(AgentSchema.safeParse({ ...agent, created_at: "ayer" }).success).toBe(false);
  });
});

describe("computeConfigHash", () => {
  it("coincide con el valor de referencia calculado en Python", () => {
    expect(computeConfigHash(config)).toBe(EXPECTED_CONFIG_HASH);
  });

  it("no depende del orden de las claves ni del orden de las herramientas", () => {
    const reordenada = {
      tools: ["web_search", "market_data"],
      max_llm_calls_per_prediction: 1,
      instructions: config.instructions,
      model_id: config.model_id,
      template: config.template,
    };
    expect(computeConfigHash(reordenada)).toBe(EXPECTED_CONFIG_HASH);
  });

  it("trata igual 'tools omitido' y 'tools vacío'", () => {
    const { tools: _omitido, ...sinTools } = config;
    expect(computeConfigHash(sinTools)).toBe(computeConfigHash({ ...sinTools, tools: [] }));
  });

  it("cambia si cambian las instrucciones", () => {
    expect(computeConfigHash({ ...config, instructions: "Otra cosa" })).not.toBe(
      EXPECTED_CONFIG_HASH,
    );
  });

  it("rechaza configuraciones inválidas", () => {
    expect(() => computeConfigHash({ ...config, max_llm_calls_per_prediction: 99 })).toThrow();
    expect(() => computeConfigHash({ ...config, tools: ["hackear"] })).toThrow();
    expect(AgentConfigSchema.safeParse({ ...config, extra: true }).success).toBe(false);
  });
});

describe("AgentVersionSchema", () => {
  const version = {
    id: "44444444-4444-4444-8444-444444444444",
    agent_id: agent.id,
    version: 1,
    config,
    config_hash: EXPECTED_CONFIG_HASH,
    created_at: "2026-11-22T12:00:00Z",
  };

  it("acepta una versión cuyo hash coincide con su configuración", () => {
    expect(AgentVersionSchema.safeParse(version).success).toBe(true);
  });

  it("rechaza una versión cuyo hash no coincide", () => {
    const manipulada = { ...version, config_hash: "00".repeat(32) };
    expect(AgentVersionSchema.safeParse(manipulada).success).toBe(false);
  });
});

describe("compatibilidad de plantillas", () => {
  const fixture = {
    template: "deterministic_v1",
    model_id: "fixture_constant_v1",
    max_llm_calls_per_prediction: 0,
    tools: [],
    p_yes_bps: 6200,
  };

  it("mantiene los valores por defecto y el hash anterior de forecaster_v1", () => {
    const legacy = { template: "forecaster_v1", model_id: "old", instructions: "example" };
    expect(AgentConfigSchema.parse(legacy)).toEqual({
      ...legacy, max_llm_calls_per_prediction: 1, tools: [],
    });
    // Vectores calculados por separado con JSON ordenado y hashlib.
    expect(computeConfigHash(legacy)).toBe("061c172d92cc9d37f1ffec19d65e135954c5e4235bce64952026018c999d1bbb");
    expect(() => computeConfigHash({ ...legacy, max_llm_calls_per_prediction: 0 })).toThrow();
    expect(() => computeConfigHash({ ...legacy, p_yes_bps: 6200 })).toThrow();
  });

  it("identifica el ejecutor determinista y sus parámetros", () => {
    expect(computeConfigHash(fixture)).toBe("666687e921695e74bfee898663283e8634585975eabdc2c9a0470026924319ce");
    expect(computeConfigHash({ ...fixture, p_yes_bps: 6201 })).not.toBe(computeConfigHash(fixture));
  });

  it.each([
    { max_llm_calls_per_prediction: 1 }, { max_llm_calls_per_prediction: undefined },
    { tools: ["market_data"] }, { instructions: "texto" }, { model_id: "otro" },
    { p_yes_bps: 0 }, { p_yes_bps: 10000 }, { p_yes_bps: 0.5 },
  ])("rechaza configuración determinista inválida %j", change => {
    expect(() => computeConfigHash({ ...fixture, ...change })).toThrow();
  });
});

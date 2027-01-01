import { afterEach, expect, it, vi } from "vitest";
import { computeConfigHash, PredictionPayloadSchema } from "@tlatoani/protocol-types";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { assignment, snapshot } from "./fixture.ts";

const models = ["ocelote_v1", "quetzal_v1"] as const;
type Model = typeof models[number];

// Vectores calculados independientemente sobre JSON canónico.
const hashes = {
  ocelote_v1: "0ec857cf2edb98ea41f90ef99f3acac67abe650f02dc4b6341f80bb3b923469c",
  quetzal_v1: "54ad59edc47cc49a7ecfe9b7117c5181feaad36dccb77b1acbb5f13a983dfe21",
};

function job(model_id: Model) {
  const config = { template: "deterministic_v1", model_id, tools: [], max_llm_calls_per_prediction: 0 };
  return {
    ...assignment,
    version: { ...assignment.version, config, config_hash: hashes[model_id] },
  };
}

function series(prices: number[], volumes = prices.map(() => 10)) {
  return { ...snapshot, observations: prices.map((price_units, index) => ({
    observed_at: new Date(Date.parse(snapshot.opens_at) + index * 1000).toISOString().replace(".000Z", "Z"),
    available_at: snapshot.as_of,
    price_units, volume_units: volumes[index],
  })) };
}

function bps(model: Model, prices: number[], volumes?: number[]) {
  return runSyntheticForecast(series(prices, volumes), job(model)).payload.p_yes_bps;
}

afterEach(() => vi.restoreAllMocks());

it("Ocelote sigue la tendencia y distingue el impulso final con el mismo desplazamiento", () => {
  expect(bps("ocelote_v1", [100, 102, 104])).toBe(6600);
  expect(bps("ocelote_v1", [100, 101, 104])).toBe(6680);
  // Neto cero, último cambio −4, paso medio 4. Impulso = −400.
  expect(bps("ocelote_v1", [100, 104, 100])).toBe(4600);
  expect(bps("ocelote_v1", [104, 102, 100])).toBe(3400);
  expect(bps("ocelote_v1", [100, 102, 104], [0, 0, 0])).toBe(6600);
});

it("Quetzal pondera la reversión por volumen relativo", () => {
  const prices = [100, 102, 104];
  expect(bps("quetzal_v1", prices)).toBe(4250);
  expect(bps("quetzal_v1", prices, [10, 10, 20])).toBe(4000);
  expect(bps("quetzal_v1", prices, [10, 10, 5])).toBe(4500);
  expect(bps("quetzal_v1", [104, 102, 100], [10, 10, 20])).toBe(6000);
  expect(bps("quetzal_v1", [100, 104, 102])).toBe(5000);
  expect(bps("quetzal_v1", [100, 104, 100])).toBe(5500);
});

it.each([[0, 0, 0], [0, 0, 10], [10, 10, 0]])("Quetzal sin volumen comparable es neutral (%i,%i,%i)", (a,b,c) => {
  expect(bps("quetzal_v1", [10, 20, 30], [a,b,c])).toBe(5000);
});

for (const model of models) {
  it(model + " usa su propia versión y conserva resultados sin reloj, azar, red ni estado rival", () => {
    const fail = (): never => { throw new Error("Efecto externo"); };
    vi.spyOn(globalThis, "fetch").mockImplementation(fail);
    vi.spyOn(Date, "now").mockImplementation(fail);
    vi.spyOn(Math, "random").mockImplementation(fail);
    const input = series([7, 9, 6]);
    const task = job(model);
    const before = structuredClone({ input, task });
    expect(computeConfigHash(task.version.config)).toBe(hashes[model]);
    const first = runSyntheticForecast(input, task);
    const other = runSyntheticForecast(input, job(model === "ocelote_v1" ? "quetzal_v1" : "ocelote_v1"));
    expect(first.snapshot_hash).toBe(other.snapshot_hash);
    expect(first.payload.config_hash).not.toBe(other.payload.config_hash);
    expect(first.llm_calls).toBe(0);
    expect(PredictionPayloadSchema.parse(first.payload)).toMatchObject({
      agent_id: task.agent.id, config_hash: hashes[model], agent_version: 1, revision: 1,
    });
    expect(runSyntheticForecast(input, task)).toEqual(first);
    expect({ input, task }).toEqual(before);
    const changed = { ...task, revision: 2, agent: { ...task.agent, current_version: 2 },
      version: { ...task.version, version: 2, id: "55555555-5555-4555-8555-555555555555" } };
    expect(runSyntheticForecast(input, changed).payload).toMatchObject({
      revision: 2, agent_version: 2, p_yes_bps: first.payload.p_yes_bps,
    });
  });

  it(model + " conserva simetría, escala y límites incluso con enteros seguros extremos", () => {
    const max = Number.MAX_SAFE_INTEGER;
    for (const prices of [[1, max], [max, max - 1, max - 2], [1, max, 2, max - 3], [4, 1, 6, 3]]) {
      const volumes = prices.map((_, i) => max - i);
      const reflected = prices.map(p => max - p + 1);
      const result = bps(model, prices, volumes);
      expect(Number.isSafeInteger(result)).toBe(true);
      expect(result).toBeGreaterThanOrEqual(1);
      expect(result).toBeLessThanOrEqual(9999);
      expect(result + bps(model, reflected, volumes)).toBe(10_000);
    }
    expect(bps(model, [100, 300, 200], [30, 20, 40])).toBe(bps(model, [1, 3, 2], [3, 2, 4]));
    expect(bps(model, [5, 5])).toBe(5000);
    expect(bps(model, [5, 5, 5], [0, 0, 0])).toBe(5000);
  });

  it(model + " rechaza datos insuficientes, nulos, tardíos y ajenos sin inventar un pronóstico", () => {
    const input = series([1, 2]);
    const task = job(model);
    expect(() => runSyntheticForecast(snapshot, task)).toThrow(/dos observaciones/);
    for (const bad of [null, [], [null]]) {
      expect(() => runSyntheticForecast({ ...input, observations: bad }, task)).toThrow();
    }
    for (const field of ["seed", "rival", "votes", "outcome", "profile"]) {
      expect(() => runSyntheticForecast({ ...input, [field]: 1 }, task)).toThrow();
      expect(() => runSyntheticForecast(input, { ...task, [field]: 1 })).toThrow();
    }
    for (const change of [{ price_units: null }, { volume_units: null }, { seed: 123 },
      { price_units: 0 }, { volume_units: -1 }, { price_units: 1.5 },
      { observed_at: snapshot.locks_at }, { available_at: snapshot.locks_at }]) {
      const observations = [input.observations[0], { ...input.observations[1], ...change }];
      expect(() => runSyntheticForecast({ ...input, observations }, task)).toThrow();
    }
  });

  it(model + " rechaza sustitución de ejecutor, versión caducada e inyección de parámetros", () => {
    const task = job(model);
    const input = series([1, 2]);
    const config = task.version.config;
    for (const change of [{ model_id: "desconocido" }, { max_llm_calls_per_prediction: 1 },
      { tools: ["market_data"] }, { p_yes_bps: 9700 }, { seed: 1 }, { votes: [] }]) {
      expect(() => computeConfigHash({ ...config, ...change })).toThrow();
    }
    const wrongHash = model === "ocelote_v1" ? hashes.quetzal_v1 : hashes.ocelote_v1;
    for (const change of [{ config_hash: wrongHash }, { version: 2 }, { created_at: snapshot.locks_at }]) {
      expect(() => runSyntheticForecast(input, { ...task, version: { ...task.version, ...change } })).toThrow();
    }
  });
}

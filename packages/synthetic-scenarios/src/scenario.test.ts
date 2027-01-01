import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { SyntheticSnapshotSchema, runSyntheticForecast } from "@tlatoani/agent-runtime";
import { canonicalize, computeConfigHash } from "@tlatoani/protocol-types";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { cutoff, example, markets } from "./fixture.ts";

// Vectores públicos solo para pruebas. La demo usa una semilla independiente.
const seed = new Uint8Array(32).fill(17);

// Referencias independientes de la serie completa, calculadas con Python (hmac y hashlib).
const vectors = {
  BTC: "46ddd02a8fd8fef8260d32a967b76982cc333f4e974312830cd429ca11998a02",
  ETH: "c8a20cf7b1b0b9ce734d25359e90387fc21d6f04ce87b44c5fa3030f0222038f",
  SOL: "3fc9c10fd8d7920813ad55a4f836018d18a0189c096e681e78b18e89a2163b8a",
};

it.each(["BTC", "ETH", "SOL"] as const)("reproduce %s sin estado global", profile => {
  const options = { ...example, profile, market_id: markets[profile] };
  const first = generateScenario(options, seed);
  const other = generateScenario(options, new Uint8Array(32).fill(19));
  const replay = generateScenario(Object.fromEntries(Object.entries(options).reverse()), seed.slice());
  expect(canonicalize(replay)).toBe(canonicalize(first));
  expect(createHash("sha256").update(canonicalize(first)).digest("hex")).toBe(vectors[profile]);
  expect(first.observations).toHaveLength(example.count);
  expect(snapshotAt(first, cutoff).observations).not.toEqual(snapshotAt(other, cutoff).observations);
  expect(seed.every(value => value === 17)).toBe(true);
});

it("separa mercados y perfiles incluso con la misma semilla", () => {
  const original = generateScenario(example, seed);
  for (const change of [{ profile: "SOL" }, { market_id: markets.ETH }]) {
    expect(generateScenario({ ...example, ...change }, seed).observations).not.toEqual(original.observations);
  }
});

it("excluye lo observado pero aún no disponible, incluye el corte exacto", () => {
  const scenario = generateScenario(example, seed);
  expect(snapshotAt(scenario, example.opens_at).observations).toHaveLength(2);
  expect(snapshotAt(scenario, "2026-01-01T11:00:59Z").observations).toHaveLength(4);
  const snapshot = snapshotAt(scenario, cutoff);
  expect(snapshot.observations).toHaveLength(5);
  expect(snapshot.observations.at(-1)?.available_at).toBe(cutoff);
  expect(SyntheticSnapshotSchema.parse(snapshot)).toEqual(snapshot);
});

it("el futuro y los datos retrasados no modifican ni un byte del pasado", () => {
  const scenario = generateScenario(example, seed);
  const asOf = "2026-01-01T11:00:30Z";
  const before = canonicalize(snapshotAt(scenario, asOf));
  const observations = scenario.observations.map(p => p.available_at > asOf
    ? { ...p, price_units: 777777, volume_units: 888888 } : p);
  const changed = { ...scenario, observations };
  expect(canonicalize(snapshotAt(changed, asOf))).toBe(before);
  expect(snapshotAt(changed, cutoff)).not.toEqual(snapshotAt(scenario, cutoff));
  const extended = generateScenario({ ...example, count: 50 }, seed);
  expect(canonicalize(snapshotAt(extended, asOf))).toBe(before);
});

it("entrega copias congeladas sin referencias al escenario completo", () => {
  const scenario = generateScenario(example, seed);
  const a = snapshotAt(scenario, cutoff);
  const b = snapshotAt(scenario, cutoff);
  expect(a).toEqual(b);
  expect(a.observations[0]).not.toBe(b.observations[0]);
  for (const value of [scenario, a, b]) {
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.observations)).toBe(true);
    expect(() => Object.assign(value.observations[0]!, { price_units: 99 })).toThrow();
  }
  expect(Object.keys(a).sort()).toEqual(["as_of","locks_at","market_id","observations","opens_at","source"]);
  for (const row of a.observations) {
    expect(Object.keys(row).sort()).toEqual(["available_at","observed_at","price_units","volume_units"]);
  }
  expect(canonicalize(scenario)).not.toContain("seed");
  expect(SyntheticSnapshotSchema.safeParse(scenario).success).toBe(false);
});

it("el runtime 4.1 recibe la misma huella para dos asignaciones independientes", () => {
  const scenario = generateScenario(example, seed);
  const deliveries = [1, 2].map(n => {
    const id = `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`;
    const config = { template: "deterministic_v1", model_id: "fixture_constant_v1",
      tools: [], max_llm_calls_per_prediction: 0, p_yes_bps: n * 2000 };
    return runSyntheticForecast(snapshotAt(scenario, cutoff), {
      agent: { id, status: "active", current_version: 1 },
      version: { id: `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`, version: 1, agent_id: id,
        config, config_hash: computeConfigHash(config), created_at: example.opens_at },
      revision: 1,
    });
  });
  expect(new Set(deliveries.map(d => d.snapshot_hash)).size).toBe(1);
  expect(deliveries.map(d => d.payload.p_yes_bps)).toEqual([2000, 4000]);
});

it.each([
  { version: 2 }, { source: "live" }, { profile: "USD" }, { market_id: "BTC" },
  { count: 0 }, { count: 10001 }, { count: 1.2 }, { step_seconds: 0 },
  { step_seconds: Number.MAX_SAFE_INTEGER }, { delay_seconds: -1 }, { delay_seconds: 0.2 },
  { initial_price_units: 0 }, { initial_price_units: Number.MAX_SAFE_INTEGER },
  { starts_at: "2026-02-30T10:00:00Z" }, { opens_at: example.locks_at },
  { starts_at: example.locks_at }, { locks_at: "2026-01-01T14:00:00.500Z" },
  { starts_at: "9999-12-31T23:59:58Z", opens_at: "9999-12-31T23:59:58Z",
    locks_at: "9999-12-31T23:59:59Z", delay_seconds: 0 },
  { outcome: true }, { votes: [] }, { rival: {} }, { seed: "abc" },
])("rechaza parámetros inválidos %j", change => {
  expect(() => generateScenario({ ...example, ...change }, seed)).toThrow();
});

it("exige 32 bytes de semilla y no los conserva en la salida", () => {
  for (const size of [0, 31, 33]) expect(() => generateScenario(example, new Uint8Array(size))).toThrow();
  const key = seed.slice();
  const scenario = generateScenario(example, key);
  key.fill(0);
  expect(scenario).toEqual(generateScenario(example, seed));
});

it.each(["2026-01-01T09:59:59Z", example.locks_at, "2026-01-01T15:00:00Z", "ayer"])(
  "rechaza cortes fuera de ventana o inválidos %s", asOf => {
    expect(() => snapshotAt(generateScenario(example, seed), asOf)).toThrow();
  },
);

it("no inventa valores antes de la primera entrega", () => {
  const scenario = generateScenario({ ...example, starts_at: example.opens_at, count: 1 }, seed);
  expect(() => snapshotAt(scenario, example.opens_at)).toThrow();
  expect(snapshotAt(scenario, cutoff).observations).toHaveLength(1);
});

it("limita la entrega a campos autorizados aunque el coordinador tenga otros datos", () => {
  const original = generateScenario(example, seed);
  const enriched = { ...original, seed, votes: 12, result: true, rival: "privado" };
  expect(snapshotAt(enriched, cutoff)).toEqual(snapshotAt(original, cutoff));
});

it("acepta el límite técnico de muestras y preserva enteros seguros", () => {
  const full = generateScenario({ ...example, count: 10000, step_seconds: 1,
    delay_seconds: 0, initial_price_units: 1 }, seed);
  expect(full.observations).toHaveLength(10000);
  expect(full.observations.every(p => Number.isSafeInteger(p.price_units) && p.price_units > 0
    && Number.isSafeInteger(p.volume_units) && p.volume_units >= 0)).toBe(true);
});

it("ejecuta la demo sin red, con hora local independiente y solo tres entregas públicas", () => {
  const entry = fileURLToPath(new URL("./demo.ts", import.meta.url));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const run = (TZ: string) => execFileSync(process.execPath,
    ["--permission", "--allow-fs-read=" + root, entry, "--seed-stdin"],
    { input: seed, encoding: "utf8", env: { TZ } });
  const result = run("UTC");
  expect(result).toBe(run("Asia/Tokyo"));
  const expected = Object.entries(markets).map(([profile, market_id]) =>
    snapshotAt(generateScenario({ ...example, profile, market_id }, seed), cutoff));
  expect(result).toBe(canonicalize(expected) + "\n");
});

it("rechaza escenarios de versión desconocida antes de proyectar", () => {
  const scenario = generateScenario(example, seed);
  // @ts-expect-error También se valida en ejecución para consumidores JavaScript.
  expect(() => snapshotAt({ ...scenario, version: 2 }, cutoff)).toThrow();
});

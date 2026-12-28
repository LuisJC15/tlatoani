import { afterEach, expect, it, vi } from "vitest";
import {
  PredictionPayloadSchema, canonicalJson, computeConfigHash,
} from "@tlatoani/protocol-types";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { assignment, snapshot } from "./fixture.ts";

const { agent, version } = assignment;
const sample = snapshot.observations[0]!;
const later = "2026-01-01T10:02:01Z";

function withProbability(p_yes_bps: number) {
  const config = { ...version.config, p_yes_bps };
  return { ...assignment, version: { ...version, config, config_hash: computeConfigHash(config) } };
}

afterEach(() => vi.restoreAllMocks());

it("reproduce el mismo payload sin reloj, azar ni solicitudes externas", () => {
  const forbidden = (): never => { throw new Error("efecto externo"); };
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(forbidden);
  vi.spyOn(Date, "now").mockImplementation(forbidden);
  vi.spyOn(Math, "random").mockImplementation(forbidden);
  const before = structuredClone({ snapshot, assignment });
  const result = runSyntheticForecast(snapshot, assignment);
  expect(result.llm_calls).toBe(0);
  expect(result.snapshot_hash).toBe("b9afd1ed5eef6f2d5b66d7227cfafd48fc206c7a544ee9e93e15a19e023c1df0");
  expect(PredictionPayloadSchema.parse(result.payload)).toEqual({
    v: 1, agent_id: agent.id, agent_version: 1, config_hash: version.config_hash,
    market_id: snapshot.market_id, revision: 1, p_yes_bps: 6200, rationale: expect.any(String),
  });
  const reversed = Object.fromEntries(Object.entries(snapshot).reverse());
  const replay = runSyntheticForecast(reversed, assignment);
  expect(replay).toEqual(result);
  expect(canonicalJson(replay.payload)).toBe(canonicalJson(result.payload));
  expect({ snapshot, assignment }).toEqual(before);
  expect(fetch).not.toHaveBeenCalled();
});

it("comparte los datos y aísla cada agente, versión y revisión", () => {
  const first = runSyntheticForecast(snapshot, assignment);
  const other = withProbability(3700);
  const id = "44444444-4444-4444-8444-444444444444";
  const second = runSyntheticForecast(snapshot, {
    agent: { ...agent, id, current_version: 2 },
    version: { ...other.version, id: "55555555-5555-4555-8555-555555555555", agent_id: id, version: 2 },
    revision: 3,
  });
  expect(second.snapshot_hash).toBe(first.snapshot_hash);
  expect(second.payload).toMatchObject({
    agent_id: id, agent_version: 2, config_hash: other.version.config_hash, revision: 3, p_yes_bps: 3700,
  });
  expect(runSyntheticForecast(snapshot, assignment)).toEqual(first);
  const changed = { ...snapshot, observations: [{ ...sample, volume_units: 41 }] };
  expect(runSyntheticForecast(changed, assignment).snapshot_hash).not.toBe(first.snapshot_hash);
});

it.each([1, 9999])("acepta el límite %i en puntos base", bps => {
  expect(runSyntheticForecast(snapshot, withProbability(bps)).payload.p_yes_bps).toBe(bps);
});

it("admite el instante de apertura y datos disponibles exactamente al corte", () => {
  const input = { ...snapshot, opens_at: snapshot.as_of };
  const current = { ...version, created_at: "2026-01-01T10:02:00.000000Z" };
  expect(runSyntheticForecast(input, { ...assignment, version: current }).payload.p_yes_bps).toBe(6200);
});

it.each([
  { as_of: snapshot.locks_at }, { opens_at: later }, { as_of: "2026-01-01T09:59:59Z" },
  { as_of: "2026-01-01T10:02:00.100Z" }, { locks_at: "inválida" },
  { market_id: "BTC" }, { source: "live" }, { observations: [] },
  { observations: [sample, sample] },
  { observations: [sample, { ...sample, observed_at: snapshot.opens_at }] },
  { observations: [sample, { ...sample, observed_at: later, available_at: later }] },
  { votes: 30 }, { rivals: [] }, { outcome: true },
])("rechaza una instantánea inválida %j", change => {
  expect(() => runSyntheticForecast({ ...snapshot, ...change }, assignment)).toThrow();
});

it.each([
  { available_at: later }, { observed_at: later }, { available_at: snapshot.opens_at },
  { price_units: 1.25 }, { volume_units: -1 }, { volume_units: Number.MAX_SAFE_INTEGER + 1 },
  { price_units: NaN }, { votes: 1 }, { rival_bps: 4200 },
])("rechaza datos futuros, incoherentes o ajenos %j", change => {
  const observations = [{ ...sample, ...change }];
  expect(() => runSyntheticForecast({ ...snapshot, observations }, assignment)).toThrow();
});

it.each([
  { revision: 0 }, { revision: 1.1 }, { votes: [] },
  { agent: { ...agent, status: "paused" } }, { agent: { ...agent, status: "banned" } },
  { agent: { ...agent, current_version: 2 } },
  { version: { ...version, agent_id: snapshot.market_id } },
  { version: { ...version, config_hash: "00".repeat(32) } },
  { version: { ...version, created_at: later } },
  { version: { ...version, created_at: "2026-01-01T10:02:00.000001Z" } },
  { version: { ...version, config: { ...version.config, p_yes_bps: 4200 } } },
])("rechaza identidad, revisión o versión incompatible %j", change => {
  expect(() => runSyntheticForecast(snapshot, { ...assignment, ...change })).toThrow();
});

it("rechaza la plantilla LLM incluso con un hash válido", () => {
  const config = { template: "forecaster_v1", model_id: "old", instructions: "example" };
  const legacy = { ...version, config, config_hash: computeConfigHash(config) };
  expect(() => runSyntheticForecast(snapshot, { ...assignment, version: legacy })).toThrow();
});

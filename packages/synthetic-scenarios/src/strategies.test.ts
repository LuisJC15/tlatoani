import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { cutoff, example, markets } from "./fixture.ts";
import { ocelote, quetzal } from "./strategy-fixture.ts";

// Mismo vector público de 4.2. Valores esperados calculados aparte.
const expected = { BTC: [3320, 5786], ETH: [4804, 5326], SOL: [5336, 4357] };

it.each(["BTC", "ETH", "SOL"] as const)("%s · entrega idéntica e inferencias independientes", profile => {
  const market_id = markets[profile];
  const scenario = generateScenario({ ...example, market_id, profile }, new Uint8Array(32).fill(17));
  const shared = snapshotAt(scenario, cutoff);
  const first = runSyntheticForecast(shared, ocelote);
  const second = runSyntheticForecast(shared, quetzal);
  expect(first.snapshot_hash).toBe(second.snapshot_hash);
  expect(first.payload.agent_id).not.toBe(second.payload.agent_id);
  expect(first.payload.config_hash).not.toBe(second.payload.config_hash);
  expect([first.payload.p_yes_bps, second.payload.p_yes_bps]).toEqual(expected[profile]);
  expect(first.payload.market_id).toBe(market_id);
  expect(second.payload.market_id).toBe(market_id);
  expect(runSyntheticForecast(shared, quetzal)).toEqual(second);
  expect(runSyntheticForecast(shared, ocelote)).toEqual(first);
  expect(() => runSyntheticForecast(scenario, ocelote)).toThrow();
});

it("alterar el futuro y el dato en tránsito no cambia ninguno de los dos pronósticos", () => {
  const scenario = generateScenario(example, new Uint8Array(32).fill(17));
  const asOf = "2026-01-01T11:00:30Z";
  const observations = scenario.observations.map(point => point.available_at > asOf
    ? { ...point, price_units: 1, volume_units: 9999 } : point);
  const changed = { ...scenario, observations };
  for (const job of [ocelote, quetzal]) {
    const run = (data: typeof scenario, time: string) => runSyntheticForecast(snapshotAt(data, time), job);
    expect(run(changed, asOf)).toEqual(run(scenario, asOf));
    expect(run(changed, cutoff).payload.p_yes_bps).not.toBe(run(scenario, cutoff).payload.p_yes_bps);
  }
});

it("reproduce el comando local en dos zonas horarias con la red deshabilitada", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const entry = fileURLToPath(new URL("./strategies-demo.ts", import.meta.url));
  const run = (TZ: string) => execFileSync(process.execPath, [
    "--permission", "--allow-fs-read=" + root, entry,
  ], { encoding: "utf8", env: { TZ } });
  const text = run("UTC");
  expect(run("America/Mexico_City")).toBe(text);
  expect(JSON.parse(text)).toEqual({
    source: "synthetic", as_of: cutoff,
    rows: Object.entries(expected).map(([profile, [a, b]]) => ({
      profile, observations: 5, snapshot_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      ocelote_v1_bps: a, quetzal_v1_bps: b,
    })),
  });
});

import assert from "node:assert/strict";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { cutoff, example, markets } from "./fixture.ts";
import { ocelote, quetzal } from "./strategy-fixture.ts";

// Solo el vector público de 4.2. Sin entradas de usuario ni rondas privadas.
const rows = Object.entries(markets).map(([profile, market_id]) => {
  const scenario = generateScenario({ ...example, profile, market_id }, new Uint8Array(32).fill(17));
  const snapshot = snapshotAt(scenario, cutoff);
  const a = runSyntheticForecast(snapshot, ocelote);
  const b = runSyntheticForecast(snapshot, quetzal);
  assert.equal(a.snapshot_hash, b.snapshot_hash);
  return {
    profile, observations: snapshot.observations.length, snapshot_hash: a.snapshot_hash,
    ocelote_v1_bps: a.payload.p_yes_bps, quetzal_v1_bps: b.payload.p_yes_bps,
  };
});

console.log(JSON.stringify({ source: "synthetic", as_of: cutoff, rows }, null, 2));

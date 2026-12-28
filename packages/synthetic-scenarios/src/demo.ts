import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalize } from "@tlatoani/protocol-types";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { cutoff, example, markets } from "./fixture.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--seed-stdin")) {
  throw new Error("Usa demo o demo --seed-stdin con 32 bytes binarios por la entrada estándar");
}
const seed = args.length ? readFileSync(0) : randomBytes(32);
try {
  const deliveries = Object.entries(markets).map(([profile, market_id]) => {
    const scenario = generateScenario({ ...example, profile, market_id }, seed);
    return snapshotAt(scenario, cutoff);
  });
  console.log(canonicalize(deliveries));
} finally {
  seed.fill(0);
}

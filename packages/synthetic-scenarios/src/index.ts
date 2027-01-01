import { createHmac, createSecretKey } from "node:crypto";
import { z } from "zod";
import { canonicalize } from "@tlatoani/protocol-types";
import { SyntheticSnapshotSchema, type SyntheticSnapshot } from "@tlatoani/agent-runtime";

const instant = z.iso.datetime({ precision: 0 });
const parameters = z.strictObject({
  source: z.literal("synthetic"),
  version: z.literal(1),
  profile: z.enum(["BTC", "ETH", "SOL"]),
  market_id: z.uuid(),
  opens_at: instant,
  locks_at: instant,
  starts_at: instant,
  count: z.int().min(1).max(10_000),
  step_seconds: z.int().positive(),
  delay_seconds: z.int().nonnegative(),
  initial_price_units: z.int().min(1).max(1_000_000_000),
});

// Amplitudes inventadas para distinguir perfiles. Sin calibración financiera.
const profiles = {
  BTC: { move: 3, volume: 17 },
  ETH: { move: 5, volume: 31 },
  SOL: { move: 7, volume: 43 },
} as const;

export type ScenarioParameters = z.infer<typeof parameters>;
type Point = SyntheticSnapshot["observations"][number];
export type Scenario = Readonly<Pick<ScenarioParameters,
  "source" | "version" | "profile" | "market_id" | "opens_at" | "locks_at"> & {
    observations: readonly Readonly<Point>[];
  }>;

function iso(ms: number) {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

// Solo para el coordinador. Cada muestra usa su instante, nunca la longitud final.
export function generateScenario(input: unknown, seed: Uint8Array): Scenario {
  if (!(seed instanceof Uint8Array) || seed.byteLength !== 32) {
    throw new Error("Se requieren 32 bytes de semilla privada");
  }
  const p = parameters.parse(input);
  const { source, version, profile, market_id, opens_at, locks_at } = p;
  const start = Date.parse(p.starts_at);
  const first = start + p.delay_seconds * 1000;
  const last = first + (p.count - 1) * p.step_seconds * 1000;
  if (opens_at >= locks_at || first >= Date.parse(locks_at) || last > Date.UTC(9999, 11, 31, 23, 59, 59)) {
    throw new RangeError("Ventana sin datos disponibles o serie fuera del intervalo UTC");
  }

  const key = createSecretKey(seed);
  const { move, volume } = profiles[profile];
  let price = p.initial_price_units;
  const observations = Array.from({ length: p.count }, (_, i) => {
    const observed_at = iso(start + i * p.step_seconds * 1000);
    const sample = createHmac("sha256", key)
      .update("TLATOANI/SYNTHETIC-SCENARIO/v1")
      .update(canonicalize({ profile, market_id, observed_at }))
      .digest();
    if (i > 0) price = Math.max(1, price + sample.readUInt32BE(0) % (2 * move + 1) - move);
    return Object.freeze({
      observed_at,
      available_at: iso(first + i * p.step_seconds * 1000),
      price_units: price,
      volume_units: sample.readUInt32BE(4) % volume,
    });
  });
  return Object.freeze({ source, version, profile, market_id, opens_at, locks_at,
    observations: Object.freeze(observations) });
}

// Única proyección que se entrega a cada agente. No copiar el escenario por expansión.
export function snapshotAt(scenario: Scenario, cutoff: string) {
  parameters.shape.version.parse(scenario.version);
  const as_of = instant.parse(cutoff);
  const { source, market_id, opens_at, locks_at } = scenario;
  const observations = scenario.observations.filter(p =>
    p.observed_at <= as_of && p.available_at <= as_of);
  const snapshot = SyntheticSnapshotSchema.parse({
    source, market_id, opens_at, locks_at, as_of, observations,
  });
  return Object.freeze({
    ...snapshot,
    observations: Object.freeze(snapshot.observations.map(point => Object.freeze(point))),
  });
}

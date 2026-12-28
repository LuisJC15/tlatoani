import { z } from "zod";
import {
  AgentSchema, AgentVersionSchema, hashCanonical,
  PredictionPayloadSchema, type PredictionPayload,
} from "@tlatoani/protocol-types";

const instant = z.iso.datetime({ precision: 0 });
const observation = z.strictObject({
  observed_at: instant,
  available_at: instant,
  price_units: z.int().positive(),
  volume_units: z.int().nonnegative(),
});

// UTC con segundos enteros permite comparar estos instantes en orden léxico.
export const SyntheticSnapshotSchema = z.strictObject({
  source: z.literal("synthetic"),
  market_id: z.uuid(),
  opens_at: instant,
  as_of: instant,
  locks_at: instant,
  observations: z.array(observation).nonempty(),
}).refine(s => s.opens_at <= s.as_of && s.as_of < s.locks_at, "Fuera de la ventana de decisión")
  .refine(s => s.observations.every((point, i, series) =>
    point.observed_at <= point.available_at && point.available_at <= s.as_of &&
    (i === 0 || series[i - 1]!.observed_at < point.observed_at)
  ), "Se requieren observaciones ordenadas y disponibles al corte");

export const AssignmentSchema = z.strictObject({
  agent: AgentSchema.pick({ id: true, status: true, current_version: true }),
  version: AgentVersionSchema,
  revision: PredictionPayloadSchema.shape.revision,
}).refine(({ agent, version }) =>
  agent.status === "active" && agent.id === version.agent_id &&
  agent.current_version === version.version, "Agente o versión no vigente");

export type SyntheticSnapshot = z.infer<typeof SyntheticSnapshotSchema>;
export type Assignment = z.infer<typeof AssignmentSchema>;
export type SyntheticForecast = {
  snapshot_hash: string;
  payload: PredictionPayload;
  llm_calls: 0;
};

// La instantánea se comparte. La identidad y la revisión se asignan por separado.
export function runSyntheticForecast(input: unknown, assignment: unknown): SyntheticForecast {
  const snapshot = SyntheticSnapshotSchema.parse(input);
  const { agent, version, revision } = AssignmentSchema.parse(assignment);
  // Ambos campos son UTC. Date.parse truncaría los microsegundos de PostgreSQL.
  // Conservamos cualquier fracción positiva y eliminamos solo una fracción nula.
  const created = version.created_at.replace(/(?:\.0+)?Z$/, "");
  if (created > snapshot.as_of.slice(0, -1)) {
    throw new Error("Versión posterior al corte");
  }
  if (version.config.template !== "deterministic_v1") {
    throw new Error("Se requiere una configuración determinista");
  }

  return {
    snapshot_hash: hashCanonical("TLATOANI/SYNTHETIC-SNAPSHOT/v1", snapshot),
    llm_calls: 0,
    payload: PredictionPayloadSchema.parse({
      v: 1,
      agent_id: agent.id,
      agent_version: version.version,
      config_hash: version.config_hash,
      market_id: snapshot.market_id,
      revision,
      p_yes_bps: version.config.p_yes_bps,
      rationale: "Ejemplo sintético de probabilidad constante.",
    }),
  };
}

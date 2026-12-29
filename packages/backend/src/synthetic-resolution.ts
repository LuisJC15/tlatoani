import type { Client } from "pg";
import {
  canonicalJson, computeCommitment, computeConfigHash, computeSpecHash, PredictionPayloadSchema,
  type ResolutionSpec,
} from "@tlatoani/protocol-types";
import { evaluateFixture, exactBrier } from "./synthetic-brier.ts";
import { checkEvidence } from "./verify.ts";

const version = "synthetic_v1";
interface Event {
  id: string; status: string; ready: boolean; digest: string; spec: ResolutionSpec; hash: string;
  ocelote: string; quetzal: string;
}
interface Result {
  id: string; raw: unknown; hash: string; outcome: boolean; value: string; valid: boolean;
}

// Solo para el laboratorio. El bloqueo también ordena dos resolutores concurrentes.
// Cada llamada requiere su propia conexión sin otra transacción en curso.
async function withEvent<T>(db: Client, id: string, action: (event: Event, result?: Result) => Promise<T>) {
  await db.query("BEGIN");
  try {
    const {rows:[event]} = await db.query<Event>(`SELECT m.id,m.status,m.resolution_spec AS spec,
        encode(m.spec_hash,'hex') AS hash,encode(e.digest,'hex') AS digest,e.ocelote,e.quetzal,
        now() >= m.resolves_at AS ready
      FROM markets m JOIN synthetic_events e ON e.market_id=m.id
      WHERE m.id=$1 AND e.registered_at < m.locks_at
        AND NOT EXISTS (SELECT 1 FROM predictions p
          WHERE p.market_id=m.id AND p.created_at < e.registered_at)
      FOR UPDATE OF m`,[id]);
    if (!event || event.id !== id || event.spec.source !== "tlatoani_fixture" ||
        computeSpecHash(event.spec) !== event.hash) throw new Error("Evento sintético incompatible");

    // Esta versión solo admite el primer resultado. Nunca corrige ni sustituye otro intento.
    const {rows:[result]} = await db.query<Result>(`SELECT r.id,r.raw_payload AS raw,
        encode(r.raw_payload_sha256,'hex') AS hash,r.outcome_yes AS outcome,r.observed_value::text AS value,
        (r.attempt=1 AND r.status='resolved' AND r.resolver_version=$2 AND r.source=$3
          AND r.fetched_at >= m.observe_at AND r.fetched_at <= clock_timestamp()
          AND r.created_at BETWEEN m.resolves_at AND clock_timestamp() AND r.onchain_tx IS NULL
          AND EXISTS (SELECT 1 FROM current_resolutions c WHERE c.id=r.id)) AS valid
      FROM resolutions r JOIN markets m ON m.id=r.market_id
      WHERE r.market_id=$1 ORDER BY r.attempt DESC LIMIT 1`,[id,version,event.spec.source]);
    if (result) {
      if (!event.ready || event.status !== "resolved" || !result.valid) {
        throw new Error("Resolución previa incompatible");
      }
      const audit = evaluateFixture(id,event.spec,result.raw);
      if (result.hash !== event.digest || audit.digest !== result.hash ||
          result.outcome !== audit.outcome || result.value !== audit.value) {
        throw new Error("Resolución sin evidencia reproducible");
      }
    } else if (event.status !== "open" && event.status !== "locked") {
      throw new Error("Estado de mercado incompatible");
    }
    const value = await action(event,result);
    await db.query("COMMIT");
    return value;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function resolveSynthetic(db: Client, marketId: string, observation: unknown) {
  return withEvent(db,marketId,async (event,prior) => {
    if (!event.ready) throw new Error("Todavía no se puede resolver");
    const raw = evaluateFixture(marketId,event.spec,observation);
    if (raw.digest !== event.digest) throw new Error("Observación distinta del registro inicial");
    if (prior) return prior.id;
    if (event.status === "open") await db.query("UPDATE markets SET status='locked' WHERE id=$1",[marketId]);
    const {rows:[row]} = await db.query<{id:string}>(`INSERT INTO resolutions
      (market_id,attempt,status,outcome_yes,observed_value,source,fetched_at,
       raw_payload,raw_payload_sha256,resolver_version)
      VALUES ($1,1,'resolved',$2,$3,$4,clock_timestamp(),$5,decode($6,'hex'),$7)
      RETURNING id`,[marketId,raw.outcome,raw.value,event.spec.source,raw.canonical,raw.digest,version]);
    await db.query("UPDATE markets SET status='resolved' WHERE id=$1",[marketId]);
    return row!.id;
  });
}

type Proof = Awaited<ReturnType<typeof checkEvidence>>;

// Verificar firmas y estado final fuera de la transacción. El laboratorio instala su RPC
// en memoria antes de cargar el cliente. El segundo SELECT vuelve a exigir la misma evidencia.
export async function scoreSynthetic(db: Client, marketId: string) {
  const {rows} = await db.query<{id:string}>(`SELECT f.id FROM final_predictions f
    JOIN synthetic_events e ON e.market_id=f.market_id
    JOIN markets m ON m.id=e.market_id
    WHERE m.id=$1 AND m.status='resolved' AND clock_timestamp()>=m.resolves_at
      AND f.agent_id IN (e.ocelote,e.quetzal) AND f.revealed_at IS NOT NULL`,[marketId]);
  const proofs = new Map<string,Proof>();
  for (const {id} of rows) proofs.set(id,await checkEvidence(db,id,true));
  return withEvent(db,marketId,async (event,result) => {
    const scores = [];
    for (const agent of [event.ocelote,event.quetzal]) {
      if (!result) {
        scores.push({agent,state:"unresolved"} as const);
        continue;
      }
      const {rows:[p]} = await db.query(`SELECT p.id,p.revision,p.commit_status,p.commit_tx,
          p.commit_slot::text AS slot,p.committed_at,encode(p.commitment,'hex') AS hash,
          v.version,v.config,encode(v.config_hash,'hex') AS config_hash,
          r.payload,r.payload_canonical,r.salt,f.id AS final_id,
          p.id=CASE WHEN p.agent_id=e.ocelote THEN b.ocelote_id ELSE b.quetzal_id END AS paired,
          r.revealed_at>=m.locks_at AND r.revealed_at<=clock_timestamp() AS timely
        FROM predictions p JOIN synthetic_events e ON p.market_id=e.market_id
        JOIN markets m ON p.market_id=m.id
        JOIN agent_versions v ON v.id=p.agent_version_id AND v.agent_id=p.agent_id
        LEFT JOIN synthetic_pairs b ON b.market_id=p.market_id AND b.revision=p.revision
        LEFT JOIN final_predictions f ON f.id=p.id
        LEFT JOIN prediction_reveals r ON r.prediction_id=p.id
        WHERE p.market_id=$1 AND p.agent_id=$2 AND p.commit_status<>'failed'
        ORDER BY p.revision DESC LIMIT 1`,[marketId,agent]);
      if (!p || p.commit_status === "pending" || !p.payload) {
        const state = !p ? "missing" : p.commit_status === "pending" ? "pending" : "unrevealed";
        scores.push({agent,state} as const);
        continue;
      }

      const proof = proofs.get(p.id);
      const payload = PredictionPayloadSchema.parse(p.payload);
      if (!proof || p.commit_status !== "confirmed" || !p.paired || !p.timely || p.final_id !== p.id ||
          proof.tx !== p.commit_tx || proof.slot !== p.slot || proof.committedAt !== p.committed_at.toISOString() ||
          proof.revision !== p.revision || proof.commitment !== p.hash ||
          payload.agent_id !== agent || payload.market_id !== marketId || payload.revision !== p.revision ||
          payload.agent_version !== p.version || payload.config_hash !== p.config_hash ||
          computeConfigHash(p.config) !== p.config_hash || canonicalJson(payload) !== p.payload_canonical ||
          computeCommitment(payload,p.salt.toString("hex")) !== p.hash) {
        throw new Error("Pronóstico final incompatible");
      }
      const brier = exactBrier(payload.p_yes_bps,result.outcome);
      const args = [p.id,result.id,brier];
      await db.query(`INSERT INTO synthetic_brier(prediction_id,resolution_id,brier)
        VALUES ($1,$2,$3) ON CONFLICT (prediction_id) DO NOTHING`,args);
      const same = await db.query(`SELECT 1 FROM synthetic_brier
        WHERE prediction_id=$1 AND resolution_id=$2 AND brier=$3`,args);
      if (!same.rowCount) throw new Error("Brier previo incompatible");
      scores.push({agent,state:"scored",prediction:p.id,resolution:result.id,brier} as const);
    }
    return scores;
  });
}

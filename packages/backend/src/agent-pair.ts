import type { KeyObject } from "node:crypto";
import type { Client } from "pg";
import {
  AssignmentSchema, runSyntheticForecast, SyntheticSnapshotSchema, type Assignment,
} from "@tlatoani/agent-runtime";
import { computeConfigHash } from "@tlatoani/protocol-types";
import { storePrediction } from "./custody.ts";

type Receipt = Awaited<ReturnType<typeof storePrediction>>;

// El coordinador fija mercado y versiones fuera de la instantánea.
// Requiere una conexión dedicada sin transacción activa y scripts/agent-pairs.sql.
export async function storeSyntheticPair(db: Client, marketId: string, input: unknown,
  assignments: readonly [Assignment, Assignment], publicKey: KeyObject): Promise<Receipt[]> {
  const snapshot = SyntheticSnapshotSchema.parse(input);
  if (assignments.length !== 2) throw new Error("Se requieren dos asignaciones");
  const ocelote = AssignmentSchema.parse(assignments[0]);
  const quetzal = AssignmentSchema.parse(assignments[1]);
  const pair = [ocelote, quetzal];
  const revision = ocelote.revision;
  if (snapshot.market_id !== marketId || marketId !== marketId.toLowerCase() ||
      ocelote.agent.id === quetzal.agent.id || quetzal.revision !== revision ||
      ocelote.version.config.model_id !== "ocelote_v1" ||
      quetzal.version.config.model_id !== "quetzal_v1") {
    throw new Error("Mercado, agentes o revisión incompatibles");
  }
  const forecasts = pair.map(a => runSyntheticForecast(snapshot, a));
  const hash = forecasts[0]!.snapshot_hash;
  if (forecasts[1]!.snapshot_hash !== hash) throw new Error("Cortes distintos");

  await db.query("BEGIN");
  try {
    // Serializa solo este mercado. Cada consulta posterior ve al ganador ya confirmado en SQL.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [marketId]);
    const market = await db.query(`SELECT 1 FROM markets WHERE id=$1 AND status='open'
      AND opens_at=$2 AND locks_at=$3 AND resolution_spec->>'source'='tlatoani_fixture'
      AND $4::timestamptz <= clock_timestamp() AND clock_timestamp() < locks_at`,
      [marketId,snapshot.opens_at,snapshot.locks_at,snapshot.as_of]);
    if (!market.rowCount) throw new Error("Mercado sintético o corte no elegible");

    for (const { agent, version } of pair) {
      if (agent.id !== agent.id.toLowerCase()) throw new Error("Identidad no canónica");
      const { rows: [row] } = await db.query(`SELECT v.config FROM agents a
        JOIN agent_versions v ON a.id=v.agent_id AND v.version=a.current_version
        WHERE a.id=$1 AND a.status='active' AND v.id=$2 AND v.version=$3
          AND v.config_hash=decode($4,'hex') AND v.created_at=$5 FOR SHARE OF a`,
        [agent.id,version.id,version.version,version.config_hash,version.created_at]);
      if (!row || computeConfigHash(row.config) !== version.config_hash) {
        throw new Error("Identidad o configuración no vigente");
      }
    }

    const { rows: [previous] } = await db.query(`SELECT b.revision, b.as_of <= $2 AS ordered, b.as_of = $2 AS same_time,
        encode(b.snapshot_hash,'hex') AS hash, b.ocelote_id, b.quetzal_id,
        o.agent_version_id AS first_version, q.agent_version_id AS second_version
      FROM synthetic_pairs b JOIN predictions o ON o.id=b.ocelote_id
        JOIN predictions q ON q.id=b.quetzal_id
      WHERE b.market_id=$1 ORDER BY b.revision DESC LIMIT 1`,
      [marketId,snapshot.as_of]);
    if (previous && (previous.first_version !== ocelote.version.id ||
        previous.second_version !== quetzal.version.id)) {
      throw new Error("Cambio de identidad o versión en el par sintético");
    }
    if (previous?.same_time && previous.hash !== hash) throw new Error("Instantánea distinta al mismo corte");
    let receipts: Receipt[];
    if (previous?.revision === revision) {
      if (previous.hash !== hash) throw new Error("Instantánea incompatible con la revisión");
      const { rows } = await db.query<Receipt>(`SELECT id,revision,encode(commitment,'hex') AS commitment
        FROM predictions WHERE market_id=$1 AND revision=$2 AND commit_status <> 'failed'
          AND id IN ($3,$4)
        ORDER BY id=$3 DESC`, [marketId,revision,previous.ocelote_id,previous.quetzal_id]);
      if (rows.length !== 2) throw new Error("Par persistido incompatible");
      receipts = rows;
    } else {
      if (revision !== (previous?.revision ?? 0) + 1 || (previous && !previous.ordered)) {
        throw new Error("Revisión o corte fuera de secuencia");
      }
      receipts = [];
      for (const { payload } of forecasts) receipts.push(await storePrediction(db,payload,publicKey));
      await db.query(`INSERT INTO synthetic_pairs
          (market_id,revision,as_of,snapshot_hash,ocelote_id,quetzal_id)
        VALUES ($1,$2,$3,decode($4,'hex'),$5,$6)`,
        [marketId,revision,snapshot.as_of,hash,receipts[0]!.id,receipts[1]!.id]);
    }
    // now() en los triggers queda fijado al BEGIN, incluso tras una espera por bloqueo.
    const open = await db.query("SELECT 1 FROM markets WHERE id=$1 AND clock_timestamp()<locks_at",[marketId]);
    if (!open.rowCount) throw new Error("Mercado cerrado durante la custodia");
    await db.query("COMMIT");
    return receipts;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

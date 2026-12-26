import type { Client } from "pg";
import { verifyDevnetPrediction, type PredictionEvidence } from "@tlatoani/arena-client";
import { computeSpecHash } from "@tlatoani/protocol-types";

type Row = Omit<PredictionEvidence, "opensAt" | "locksAt" | "observeAt"> & {
  opensAt: string;
  locksAt: string;
  observeAt: string;
  spec: unknown;
};

// La firma y los campos comprometidos son inmutables una vez fijados en v0.2.
const lookup = `
  SELECT p.commit_tx AS tx, a.onchain_pubkey AS agent, p.market_id AS "marketId",
         p.revision, encode(p.commitment, 'hex') AS "commitmentHash",
         m.onchain_pda AS "marketPda", m.resolution_spec AS spec,
         encode(m.spec_hash,'hex') AS "specHash",
         extract(epoch from m.opens_at)::bigint AS "opensAt",
         extract(epoch from m.locks_at)::bigint AS "locksAt",
         extract(epoch from m.observe_at)::bigint AS "observeAt"
    FROM predictions p JOIN agents a ON a.id = p.agent_id
    JOIN markets m ON m.id = p.market_id
   WHERE p.id = $1 AND p.commit_status IN ('pending','confirmed')
     AND p.commit_tx IS NOT NULL AND a.onchain_pubkey IS NOT NULL
     AND m.opens_at = date_trunc('second',m.opens_at)
     AND m.locks_at = date_trunc('second',m.locks_at)
     AND m.observe_at = date_trunc('second',m.observe_at)
     AND (p.revision = 1 OR EXISTS (
       SELECT 1 FROM predictions prev WHERE prev.agent_id = p.agent_id
         AND prev.market_id = p.market_id AND prev.revision = p.revision - 1
         AND prev.commit_status = 'confirmed'))`;

export async function checkEvidence(db: Client, id: string, requireLatest: boolean) {
  const { rows: [row] } = await db.query<Row>(lookup, [id]);
  if (!row) throw new Error("Predicción sin evidencia verificable o sin revisión previa");
  if (computeSpecHash(row.spec) !== row.specHash) throw new Error("Especificación alterada");
  const { tx, slot, blockTime } = await verifyDevnetPrediction({
    ...row, opensAt: BigInt(row.opensAt), locksAt: BigInt(row.locksAt), observeAt: BigInt(row.observeAt),
  }, requireLatest);
  return { revision: row.revision, commitment: row.commitmentHash, tx, slot: slot.toString(),
    committedAt: new Date(Number(blockTime) * 1000).toISOString() };
}

export async function verifyPrediction(db: Client, id: string) {
  const { revision, tx, slot, committedAt } = await checkEvidence(db, id, false);
  // Sin transacción SQL abierta durante el RPC. confirm_prediction puede afectar cero filas.
  const args = [id, tx, slot, committedAt];
  await db.query("BEGIN");
  try {
    await db.query("SELECT confirm_prediction($1,$2,$3,$4)", args);
    const saved = await db.query(`SELECT 1 FROM predictions
      WHERE id=$1 AND commit_status='confirmed' AND commit_tx=$2
        AND commit_slot=$3 AND committed_at=$4`, args);
    if (saved.rowCount !== 1) throw new Error("Confirmación incompatible con el estado persistido");
    await db.query("COMMIT");
    return { id, revision, tx, slot, committedAt };
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

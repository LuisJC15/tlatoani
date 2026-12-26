import type { KeyObject } from "node:crypto";
import type { Client } from "pg";
import { unseal } from "./custody.ts";
import { checkEvidence } from "./verify.ts";

export async function revealPrediction(db: Client, id: string, loadKey: (keyId: string) => KeyObject) {
  const eligible = await db.query(`SELECT 1 FROM final_predictions f JOIN markets m ON m.id=f.market_id
    WHERE f.id=$1 AND now() >= m.locks_at AND NOT EXISTS (
      SELECT 1 FROM predictions p WHERE p.agent_id=f.agent_id AND p.market_id=f.market_id
        AND p.revision>f.revision AND p.commit_status <> 'failed')`, [id]);
  if (!eligible.rowCount) throw new Error("Predicción no revelable");

  const evidence = await checkEvidence(db, id, true);
  const { rows: [row] } = await db.query(`
    SELECT f.id, encode(f.commitment,'hex') AS commitment, s.key_id AS "keyId", s.sealed
    FROM final_predictions f JOIN prediction_secrets s ON s.prediction_id=f.id
    WHERE f.id=$1 AND f.commit_tx=$2 AND f.commit_slot=$3 AND f.committed_at=$4
      AND f.commitment=decode($5,'hex')`,
    [id,evidence.tx,evidence.slot,evidence.committedAt,evidence.commitment]);
  if (!row || !/^[0-9a-f]{64}$/.test(row.keyId)) throw new Error("Evidencia local incompleta");

  const { canonical, salt } = unseal(row, loadKey(row.keyId));
  try {
    // El trigger vuelve a validar el cierre, la revisión, las referencias y el hash.
    const args = [id,canonical,salt];
    const saved = await db.query(`INSERT INTO prediction_reveals(prediction_id,payload_canonical,payload,salt)
      VALUES($1,$2::text,$2::text::jsonb,$3) ON CONFLICT (prediction_id) DO NOTHING`, args);
    if (!saved.rowCount) {
      const same = await db.query(`SELECT 1 FROM prediction_reveals WHERE prediction_id=$1
        AND payload_canonical=$2 AND salt=$3`, args);
      if (!same.rowCount) throw new Error("Revelación incompatible");
    }
    return { id: row.id, revision: evidence.revision, revealed: true };
  } finally {
    salt.fill(0);
  }
}

import type { Client } from "pg";
import { prepareDevnetTransaction, signerAddress, type devnetRound } from "@tlatoani/arena-client";

type Signers = Pick<Awaited<ReturnType<typeof devnetRound>>, "authority" | "agent">;

// La fila contiene el hash producido por storePrediction. El firmante no recibe la sal.
export async function submitStored(db: Client, id: string, signers: Signers) {
  const { rows: [attempt] } = await db.query(`
    SELECT p.market_id, p.revision, encode(p.commitment,'hex') AS hash, p.commit_tx,
           p.commit_status, m.status='open' AND clock_timestamp() >= m.opens_at
             AND clock_timestamp() < m.locks_at AS active
      FROM predictions p JOIN agents a ON a.id=p.agent_id JOIN markets m ON m.id=p.market_id
     WHERE p.id=$1 AND a.onchain_pubkey=$2`, [id,await signerAddress(signers.agent.publicKey)]);
  if (!attempt || attempt.commit_status === "failed") throw new Error("Intento inválido");
  if (attempt.commit_tx) return attempt.commit_tx as string;
  if (!attempt.active) throw new Error("Mercado cerrado");
  const base = { marketId:attempt.market_id, commitmentHash:attempt.hash, agent:signers.agent };
  const tx = await prepareDevnetTransaction(signers.authority, attempt.revision === 1
    ? { ...base, kind:"commit" } : { ...base, kind:"revise", revision:attempt.revision });

  // Autocommit antes de enviar. Solo gana un firmante, incluso con blockhashes distintos.
  const saved = await db.query(`UPDATE predictions p SET commit_tx=$2 FROM markets m
    WHERE p.id=$1 AND p.market_id=m.id AND p.commit_status='pending' AND p.commit_tx IS NULL
      AND m.status='open' AND clock_timestamp() >= m.opens_at AND clock_timestamp() < m.locks_at`,
    [id,tx.signature]);
  if (!saved.rowCount) throw new Error("Firma concurrente o mercado cerrado");
  await tx.sendAndConfirm();
  return tx.signature;
}

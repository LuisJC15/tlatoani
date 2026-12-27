import type { Client } from "pg";
import { prepareDevnetTransaction, signerAddress, type devnetRound } from "@tlatoani/arena-client";

type Signers = Pick<Awaited<ReturnType<typeof devnetRound>>, "authority" | "agent">;

// Durante la simulación pueden cambiar el estado del agente y su versión.
const eligible = `a.status='active' AND av.version=a.current_version
  AND m.status='open' AND clock_timestamp() >= m.opens_at AND clock_timestamp() < m.locks_at`;

export async function reserveSignature(db: Client, id: string, signature: string) {
  const saved = await db.query(`UPDATE predictions p SET commit_tx=$2
    FROM markets m, agents a, agent_versions av
    WHERE p.id=$1 AND p.market_id=m.id AND p.commit_status='pending' AND p.commit_tx IS NULL
      AND a.id=p.agent_id AND av.id=p.agent_version_id AND av.agent_id=a.id AND ${eligible}`,
    [id, signature]);
  if (!saved.rowCount) throw new Error("Firma concurrente o intento ya no elegible");
}

// La fila contiene el hash producido por storePrediction. El firmante no recibe la sal.
export async function submitStored(db: Client, id: string, signers: Signers) {
  const { rows: [attempt] } = await db.query(`
    SELECT p.market_id, p.revision, encode(p.commitment,'hex') AS hash, p.commit_tx,
           p.commit_status, ${eligible} AS active
      FROM predictions p JOIN agents a ON a.id=p.agent_id JOIN markets m ON m.id=p.market_id
      JOIN agent_versions av ON av.id=p.agent_version_id AND av.agent_id=a.id
     WHERE p.id=$1 AND a.onchain_pubkey=$2`, [id,await signerAddress(signers.agent.publicKey)]);
  if (!attempt || attempt.commit_status === "failed") throw new Error("Intento inválido");
  if (attempt.commit_tx) return attempt.commit_tx as string;
  if (!attempt.active) throw new Error("Agente, versión o mercado no elegible");
  const base = { marketId:attempt.market_id, commitmentHash:attempt.hash, agent:signers.agent };
  const tx = await prepareDevnetTransaction(signers.authority, attempt.revision === 1
    ? { ...base, kind:"commit" } : { ...base, kind:"revise", revision:attempt.revision });

  // Autocommit antes de enviar. Solo gana un firmante, incluso con blockhashes distintos.
  await reserveSignature(db, id, tx.signature);
  await tx.sendAndConfirm();
  return tx.signature;
}

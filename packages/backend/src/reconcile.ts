import { setTimeout as wait } from "node:timers/promises";
import { assertFinalizedReceipts, verifyDevnetMarket, verifyDevnetPrediction } from "@tlatoani/arena-client";
import { computeSpecHash } from "@tlatoani/protocol-types";
import type { Client } from "pg";
import history from "./history.json" with {type:"json"};

const authority = "9vm81Sse7T2qtfnVDhenpJqi1FZa9Sr9uKUhDEAirtXj";

async function read<T>(request: () => Promise<T>) {
  // El cliente limita cada llamada a 15 s. Un reintento únicamente ante 429.
  return request().catch(async error => {
    if (error?.context?.statusCode!==429) throw error;
    await wait(1500);
    return request();
  });
}

// Lista cerrada de recibos públicos, nunca parámetros de la petición del navegador.
export async function verifyHistory(round: typeof history[number]) {
  const {marketId,marketPda,agent,specHash,receipts} = round;
  const spec = {source:"tlatoani_fixture",series_id:"synthetic_v1",
    observe_at:new Date(round.observeAt*1000).toISOString().replace(".000Z","Z"),
    comparison:"gt",threshold:50,scale:0,void_after_hours:1};
  if (computeSpecHash(spec)!==specHash || receipts.length!==3) throw new Error("Manifiesto inválido");
  const common = {marketId,marketPda,specHash,opensAt:BigInt(round.opensAt),
    locksAt:BigInt(round.locksAt),observeAt:BigInt(round.observeAt)};
  await read(()=>assertFinalizedReceipts(receipts));
  for (const [revision, expected] of receipts.entries()) {
    const input = {...common, tx:expected.signature};
    const verify = () => revision===0 ? verifyDevnetMarket({...input,authority})
      : verifyDevnetPrediction({...input,agent,revision,expectedAuthority:authority,
          commitmentHash:expected.commitment!},revision===receipts.length-1);
    const actual = await read(verify);
    if (actual.tx!==expected.signature || actual.slot!==BigInt(expected.slot) ||
        actual.blockTime!==BigInt(expected.blockTime)) throw new Error("Recibo incompatible");
  }
}

// Solo el proceso de conciliación usa este login. Nunca mantener una transacción
// abierta durante el RPC ni dejar vigente una comprobación previa si se interrumpe.
export async function reconcile(db: Client) {
  const lock = await db.query("SELECT pg_try_advisory_lock(190019) AS ok");
  if (!lock.rows[0]?.ok) throw new Error("Conciliación en curso");
  try {
    await db.query("UPDATE tracking.observations SET verified=false, checked_at=NULL");
    let complete = true;
    for (const round of history) {
      try {
        await verifyHistory(round);
      } catch {
        console.log("Sin verificación finalizada para",round.code);
        complete=false;
        continue;
      }
      const saved = await db.query(`INSERT INTO tracking.observations
        (code,market_id,agent,market_pda,spec_hash,receipts,verified,checked_at)
        VALUES ($1,$2,$3,$4,$5,$6,true,statement_timestamp())
        ON CONFLICT (code) DO UPDATE SET verified=true,checked_at=excluded.checked_at
        WHERE observations.market_id=excluded.market_id AND observations.agent=excluded.agent
          AND observations.market_pda=excluded.market_pda AND observations.spec_hash=excluded.spec_hash
          AND observations.receipts=excluded.receipts`,
        [round.code,round.marketId,round.agent,round.marketPda,round.specHash,JSON.stringify(round.receipts)]);
      if (saved.rowCount!==1) throw new Error("Referencia anterior incompatible");
      console.log("Finalizadas",round.code,round.receipts.map(tx=>tx.slot).join(", "));
    }
    return complete;
  } finally {
    await db.query("SELECT pg_advisory_unlock(190019)");
  }
}

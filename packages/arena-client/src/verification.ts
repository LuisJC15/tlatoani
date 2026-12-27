import { address, getPublicKeyFromAddress } from "@solana/addresses";
import { signature, verifySignature } from "@solana/keys";
import {
  appendTransactionMessageInstruction, createTransactionMessage, decompileTransactionMessage,
  getCompiledTransactionMessageDecoder, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash, assertIsTransactionMessageWithBlockhashLifetime,
} from "@solana/transaction-messages";
import { compileTransaction, getSignatureFromTransaction, getTransactionDecoder } from "@solana/transactions";
import { checkedDevnetRpc, createArenaClient } from "./accounts.ts";
import { configPda, marketPda, commitmentPda } from "./addresses.ts";
import { commitPredictionInstruction, revisePredictionInstruction } from "./instructions.ts";

export interface PredictionEvidence {
  tx: string;
  agent: string;
  marketId: string;
  marketPda: string;
  specHash: string;
  opensAt: bigint;
  locksAt: bigint;
  observeAt: bigint;
  commitmentHash: string;
  revision: number;
}

/** Solo admite el formato v0 de una acción emitido por prepareDevnetTransaction. */
export async function verifyDevnetPrediction(input: PredictionEvidence, requireLatest = false): Promise<{
  tx: string; slot: bigint; blockTime: bigint;
}> {
  const tx = signature(input.tx);
  const agent = address(input.agent);
  const rpc = await checkedDevnetRpc();
  const result = await rpc.getTransaction(tx, {
    encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0,
  }).send({ abortSignal: AbortSignal.timeout(15000) });
  if (result?.meta?.err !== null || result.blockTime == null || !(result.slot > 0n)) {
    throw new Error("Sin evidencia finalizada exitosa y completa");
  }
  const { slot, blockTime } = result;
  if (blockTime < input.opensAt || blockTime >= input.locksAt) {
    throw new Error("Block time fuera de ventana");
  }
  const decoded = getTransactionDecoder().decode(Buffer.from(result.transaction[0], "base64"));
  if (Object.keys(decoded.signatures).length !== 2) throw new Error("Se esperaban dos firmas");
  if (getSignatureFromTransaction(decoded) !== tx) throw new Error("Firma inesperada");
  const compiled = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
  if (compiled.version !== 0) throw new Error("Se esperaba una transacción v0");
  const original = decompileTransactionMessage(compiled);
  assertIsTransactionMessageWithBlockhashLifetime(original);

  // Un solo banco finalizado para la PDA, la configuración y el reloj de Anchor.
  const [[configKey],[marketKey],[commitKey]] = await Promise.all([
    configPda(), marketPda(input.marketId), commitmentPda(input.marketId,agent),
  ]);
  const keys = [configKey,marketKey,commitKey];
  if (requireLatest) keys.push(address("SysvarC1ock11111111111111111111111111111111"));
  const snapshot = await rpc.getMultipleAccounts(keys, {
    encoding: "base64", commitment: "finalized", minContextSlot: slot,
  }).send({ abortSignal: AbortSignal.timeout(15000) });
  if (snapshot.context.slot < slot) throw new Error("Estado anterior al compromiso");
  if (requireLatest) {
    const clock = snapshot.value[3];
    const data = clock && Buffer.from(clock.data[0], "base64");
    if (!data || clock.executable || clock.owner !== "Sysvar1111111111111111111111111111111111111"
        || data.length !== 40 || data.readBigUInt64LE(0) !== snapshot.context.slot
        || data.readBigInt64LE(32) < input.locksAt) {
      throw new Error("Cierre sin confirmar en Solana");
    }
  }
  const client = createArenaClient(async key => {
    const account = snapshot.value[keys.indexOf(key)];
    return account ? { ...account, data: Buffer.from(account.data[0],"base64") } : null;
  });
  const [config, market, latest] = await Promise.all([
    client.getConfig(), client.getMarket(input.marketId), client.getCommitment(input.marketId, agent),
  ]);
  if (!config || !market || market.address !== input.marketPda || market.specHash !== input.specHash
      || market.locksAt !== input.locksAt || market.observeAt !== input.observeAt) {
    throw new Error("Configuración o mercado inconsistente");
  }
  // La PDA se sobrescribe. Para revisiones anteriores la prueba es el mensaje firmado.
  if (!latest || latest.revision < input.revision || (requireLatest && latest.revision !== input.revision) ||
      (latest.revision === input.revision && latest.commitmentHash !== input.commitmentHash)) {
    throw new Error("Estado de compromiso inconsistente");
  }
  const { authority } = config;
  const prediction = { ...input, authority, agent };
  const ix = input.revision === 1
    ? await commitPredictionInstruction(prediction)
    : await revisePredictionInstruction(prediction);
  const message = setTransactionMessageFeePayer(authority, createTransactionMessage({ version: 0 }));
  const timed = setTransactionMessageLifetimeUsingBlockhash(original.lifetimeConstraint, message);
  const expected = compileTransaction(appendTransactionMessageInstruction(ix, timed));
  if (!Buffer.from(expected.messageBytes).equals(Buffer.from(decoded.messageBytes))) {
    throw new Error("Mensaje distinto del compromiso esperado");
  }
  for (const signer of [authority, agent]) {
    const sig = decoded.signatures[signer];
    if (!sig || !await verifySignature(await getPublicKeyFromAddress(signer), sig, decoded.messageBytes)) {
      throw new Error("Firma inválida");
    }
  }
  return { tx, slot, blockTime };
}

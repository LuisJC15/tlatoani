import type { webcrypto } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { verifySignature } from "@solana/keys";
import { getAddressFromPublicKey } from "@solana/addresses";
import {
  appendTransactionMessageInstruction, createTransactionMessage,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/transaction-messages";
import {
  compileTransaction, getBase64EncodedWireTransaction, getSignatureFromTransaction, signTransaction,
} from "@solana/transactions";
import type { Market } from "@tlatoani/protocol-types";
import { checkedDevnetRpc } from "./accounts.ts";
import {
  commitPredictionInstruction, createMarketInstruction, revisePredictionInstruction,
} from "./instructions.ts";

interface Prediction {
  agent: webcrypto.CryptoKeyPair;
  marketId: string;
  commitmentHash: string;
}

export type ArenaAction =
  | { kind: "create"; market: Market }
  | (Prediction & { kind: "commit" })
  | (Prediction & { kind: "revise"; revision: number });

const timeout = () => ({ abortSignal: AbortSignal.timeout(15000) });

/** Firma una sola acción de Arena. El envío requiere una llamada explícita. */
export async function prepareDevnetTransaction(authority: webcrypto.CryptoKeyPair, action: ArenaAction) {
  const rpc = await checkedDevnetRpc();
  const payer = await getAddressFromPublicKey(authority.publicKey);
  const signers = [authority];
  let instruction;
  if (action.kind === "create") {
    instruction = await createMarketInstruction(payer, action.market);
  } else {
    signers.push(action.agent);
    const prediction = {
      authority: payer, agent: await getAddressFromPublicKey(action.agent.publicKey),
      marketId: action.marketId, commitmentHash: action.commitmentHash,
    };
    if (action.kind === "commit") instruction = await commitPredictionInstruction(prediction);
    else if (action.kind === "revise") {
      instruction = await revisePredictionInstruction({ ...prediction, revision: action.revision });
    } else throw new Error("Acción de Arena desconocida");
  }
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(timeout());
  const message = setTransactionMessageFeePayer(payer, createTransactionMessage({ version: 0 }));
  const timed = setTransactionMessageLifetimeUsingBlockhash(lifetime, message);
  const unsigned = compileTransaction(appendTransactionMessageInstruction(instruction, timed));
  // Una simulación firmada entregaría al RPC una transacción transmisible antes
  // de reservar la firma en PostgreSQL. Conservamos el mensaje y simulamos con ceros.
  const { value } = await rpc.simulateTransaction(getBase64EncodedWireTransaction(unsigned), {
    encoding: "base64", commitment: "confirmed", sigVerify: false,
  }).send(timeout());
  if (value.err) {
    throw new Error("La simulación de Arena fue rechazada", { cause: value.err });
  }

  const signed = await signTransaction(signers, unsigned);
  for (const { publicKey } of signers) {
    const sig = signed.signatures[await getAddressFromPublicKey(publicKey)];
    if (!sig || !await verifySignature(publicKey, sig, signed.messageBytes)) {
      throw new Error("Firma local de Arena inválida");
    }
  }
  const signature = getSignatureFromTransaction(signed);
  const wire = getBase64EncodedWireTransaction(signed);

  async function submit() {
    const received = await rpc.sendTransaction(wire, {
      encoding: "base64", preflightCommitment: "confirmed", skipPreflight: false, maxRetries: 3n,
    }).send(timeout());
    if (received !== signature) throw new Error("El RPC devolvió una firma inesperada");
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const { value: [status] } = await rpc.getSignatureStatuses([signature]).send(timeout());
      if (status?.confirmationStatus === "finalized") {
        if (status.err) throw new Error(`La transacción ${signature} falló`, { cause: status.err });
        return { signature, slot: status.slot };
      }
      await delay(1500);
    }
    throw new Error(`Estado pendiente de ${signature}. Consulta la firma antes de reintentar.`);
  }

  // Un fallo de red puede ocurrir después de la recepción de la transacción.
  let submission: ReturnType<typeof submit> | undefined;
  return {
    signature, unitsConsumed: value.unitsConsumed, lastValidBlockHeight: lifetime.lastValidBlockHeight,
    sendAndConfirm: () => submission ??= submit(),
  };
}

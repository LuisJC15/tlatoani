// Ejercicio sintético de devnet. Los datos de prueba se revelan al cerrar el mercado.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { getAddressFromPublicKey } from "@solana/addresses";
import { createKeyPairFromBytes, generateKeyPair } from "@solana/keys";
import { computeCommitment, computeConfigHash, computeSpecHash, MarketSchema } from "@tlatoani/protocol-types";
import {
  ARENA_PROGRAM, createDevnetClient, prepareDevnetTransaction, type ArenaAction,
} from "@tlatoani/arena-client";
import { checkedDevnetRpc } from "../src/accounts.ts";

const [flag, file] = process.argv.slice(2);
if (flag !== "--send-devnet" || !file) {
  throw new Error("Uso: node scripts/round-devnet.ts --send-devnet <ruta de la autoridad de prueba>");
}

async function loadAuthority(path: string) {
  let bytes: Uint8Array;
  try {
    const values = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(values) || values.length !== 64 ||
        !values.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) throw new Error();
    bytes = Uint8Array.from(values);
    values.fill(0);
  } catch {
    throw new Error("No se pudo leer el archivo de clave de prueba");
  }
  try {
    return await createKeyPairFromBytes(bytes);
  } finally {
    bytes.fill(0);
  }
}

const client = await createDevnetClient();
const config = await client.getConfig();
assert(config, "Falta ArenaConfig");
const authority = await loadAuthority(file);
assert.equal(await getAddressFromPublicKey(authority.publicKey), config.authority);
const agent = await generateKeyPair();
const agentKey = await getAddressFromPublicKey(agent.publicKey);
const rpc = await checkedDevnetRpc();
const slot = await rpc.getSlot({ commitment: "finalized" }).send();
const blockTime = await rpc.getBlockTime(slot).send();
assert(blockTime !== null);
const start = Number(blockTime);
const iso = (seconds: number) => new Date((start + seconds) * 1000).toISOString().replace(".000Z", "Z");
const resolution_spec = {
  source: "tlatoani_fixture", series_id: "synthetic_v1", observe_at: iso(180),
  comparison: "gt", threshold: 50, scale: 0, void_after_hours: 1,
};
const market = MarketSchema.parse({
  id: randomUUID(), season_id: randomUUID(), status: "draft", category: "macro",
  question: "Prueba devnet: ¿superará 50 el indicador sintético?",
  description: "Ejercicio técnico sin puntuación ni efectos económicos.",
  opens_at: iso(0), created_at: iso(0), locks_at: iso(150), resolves_at: iso(240),
  resolution_spec, spec_hash: computeSpecHash(resolution_spec),
});
const agentId = randomUUID();
const agentConfig = {
  template: "forecaster_v1", model_id: "synthetic_devnet_v1",
  instructions: "Usa una secuencia fija de prueba sin consultar un modelo.",
};
function predict(revision: number, probability: number) {
  const salt = randomBytes(32).toString("hex");
  const payload = {
    v: 1, agent_id: agentId, market_id: market.id, agent_version: 1, revision,
    config_hash: computeConfigHash(agentConfig), p_yes_bps: probability,
    rationale: "Dato sintético para verificar el protocolo.",
  };
  return { payload, salt, commitmentHash: computeCommitment(payload, salt) };
}
const receipts = [];
async function execute(action: ArenaAction) {
  const tx = await prepareDevnetTransaction(authority, action);
  console.error("Simulación OK", action.kind, tx.signature, tx.unitsConsumed);
  const receipt = await tx.sendAndConfirm();
  console.error("Finalizada", action.kind, receipt.slot);
  return { kind: action.kind, ...receipt };
}

console.error("Mercado", market.id, "cierre", market.locks_at, "agente", agentKey);
receipts.push(await execute({ kind: "create", market }));
const onChain = await client.getMarket(market.id);
assert(onChain);
assert.equal(onChain.specHash, market.spec_hash);
assert.equal(onChain.locksAt, BigInt(start + 150));
assert.equal(onChain.observeAt, BigInt(start + 180));
console.error("PDA del mercado", onChain.address);

const first = predict(1, 7200);
const base = { agent, marketId: market.id };
receipts.push(await execute({ ...base, kind: "commit", commitmentHash: first.commitmentHash }));
const initial = await client.getCommitment(market.id, agentKey);
assert(initial);
assert.equal(initial.revision, 1);
assert.equal(initial.commitmentHash, first.commitmentHash);
assert.equal(initial.firstCommittedAt, initial.lastCommittedAt);
console.error("PDA del compromiso", initial.address);

const second = predict(initial.revision + 1, 6500);
receipts.push(await execute({
  ...base, kind: "revise", revision: second.payload.revision, commitmentHash: second.commitmentHash,
}));
const revised = await client.getCommitment(market.id, agentKey);
assert(revised);
assert.equal(revised.address, initial.address);
assert.equal(revised.revision, 2);
assert.equal(revised.commitmentHash, second.commitmentHash);
assert.equal(revised.firstCommittedAt, initial.firstCommittedAt);
assert(revised.lastCommittedAt >= initial.lastCommittedAt && revised.lastCommittedAt < onChain.locksAt);
console.error("Revisión 2 verificada. Esperando el cierre.");

const deadline = Date.now() + 240000;
while (true) {
  if (Date.now() > deadline) throw new Error("No se pudo verificar el cierre");
  const current = await rpc.getSlot({ commitment: "finalized" }).send();
  const time = await rpc.getBlockTime(current).send();
  if (time !== null && time >= onChain.locksAt) break;
  await delay(5000);
}

// El intento tardío solo se simula. Verificamos el código exacto de Anchor.
await assert.rejects(prepareDevnetTransaction(authority, {
  ...base, kind: "revise", revision: 3, commitmentHash: predict(3, 8000).commitmentHash,
}), (error: unknown) => {
  assert(error instanceof Error);
  const cause = error.cause as { InstructionError?: [number | bigint, { Custom?: number | bigint }] };
  assert(cause?.InstructionError);
  const [index, reason] = cause.InstructionError;
  assert(index === 0 || index === 0n);
  assert(reason.Custom === 6004 || reason.Custom === 6004n);
  return true;
});
assert.deepEqual(await client.getCommitment(market.id, agentKey), revised);
console.error("MarketLocked verificado. La revisión 2 sigue intacta.");
console.log(JSON.stringify({
  program: ARENA_PROGRAM, cluster: "devnet", market, onChain, agentKey, agentConfig,
  first, initial, second, revised, receipts, lateRevisionSimulation: "MarketLocked",
}, (_, value) => typeof value === "bigint" ? value.toString() : value, 2));

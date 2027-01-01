import "./offline.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { commitmentPda, signerAddress } from "@tlatoani/arena-client";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { canonicalJson, computeCommitment } from "@tlatoani/protocol-types";
import { syntheticRpc } from "../../arena-client/scripts/synthetic-rpc.mjs";
import { storeSyntheticPair } from "../src/agent-pair.ts";
import { storePrediction } from "../src/custody.ts";
import { submitStored } from "../src/submit.ts";
import { latestAttempt } from "../src/resume.ts";
import { verifyPrediction } from "../src/verify.ts";
import { revealPrediction } from "../src/reveal.ts";
import { laboratory, seedRounds, iso, pair } from "./agent-lab.mjs";

const signer = () => crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
const count = async (db,table) => (await db.query("SELECT count(*)::int AS n FROM "+table)).rows[0].n;

test("4.4 · custodia y recuperación local de Ocelote y Quetzal", async t => {
  const {publicKey,privateKey} = generateKeyPairSync("rsa",{modulusLength:3072});
  const [authority,...agents] = await Promise.all([signer(),signer(),signer()]);
  const rpc = await syntheticRpc(await signerAddress(authority.publicKey));
  const lab = await laboratory(t);
  let {db,writer,verifier,opener} = lab.sessions;
  const {rounds,locks} = await seedRounds(db,rpc,agents);
  const [btc,eth] = rounds;
  const save = (c,market,snapshot,assignments) =>
    storeSyntheticPair(c,market.id,snapshot,assignments,publicKey);
  const sign = (c,id,i) => submitStored(c,id,{authority,agent:agents[i]});
  let keyRequests = 0;
  const key = () => { keyRequests++; return privateKey; };
  const open = (c,id) => revealPrediction(c,id,key);

  await assert.rejects(save(writer[0],btc,btc.first,[]),/dos asignaciones/);
  await assert.rejects(save(writer[0],btc,eth.first,pair(1)),/incompatibles/);
  await assert.rejects(save(writer[0],btc,btc.first,pair(1).reverse()),/incompatibles/);
  await assert.rejects(save(writer[0],btc,btc.first,[pair(1)[0],pair(2)[1]]),/incompatibles/);
  const forged = structuredClone(pair(1));
  forged[1].version.id = randomUUID();
  await assert.rejects(save(writer[0],btc,btc.first,forged),/Identidad/);
  forged[1].version.config_hash = "0".repeat(64);
  await assert.rejects(save(writer[0],btc,btc.first,forged),{name:"ZodError"});
  await assert.rejects(save(writer[0],btc,{...btc.first,as_of:iso(locks-1)},pair(1)),/no elegible/);
  await assert.rejects(save(writer[0],btc,{...btc.first,locks_at:iso(locks+1)},pair(1)),/no elegible/);
  await assert.rejects(save(writer[0],btc,btc.first,pair(2)),/secuencia/);
  for (const c of [...writer,...verifier]) {
    await assert.rejects(c.query("SELECT 1 FROM prediction_secrets"),{code:"42501"});
  }
  assert.equal(await count(db,"predictions"),0);
  t.diagnostic("Identidad, configuración, mercado, tiempo y permisos verificados");

  // La misma carga produce compromisos diferentes en intentos independientes.
  // Abortamos ambas transacciones sin abrir los sobres ni afectar el ejercicio.
  async function trial() {
    const c = writer[0];
    await c.query("BEGIN");
    try {
      const {payload} = runSyntheticForecast(btc.first,pair(1)[0]);
      return (await storePrediction(c,payload,publicKey)).commitment;
    } finally {
      await c.query("ROLLBACK");
    }
  }
  assert.notEqual(await trial(),await trial());

  const stored = new Map();
  for (const round of rounds) {
    for (const [revision,snapshot] of [[1,round.first],[2,round.second]]) {
      const [receipts,replay] = await Promise.all(writer.map(c => save(c,round,snapshot,pair(revision))));
      assert.deepEqual(receipts,replay);
      if (revision === 2) stored.set(round.id,receipts);
      if (revision === 1) {
        await assert.rejects(save(writer[0],round,round.second,pair(1)),/Instantánea/);
        const changed = structuredClone(round.first);
        changed.observations[0].price_units++;
        await assert.rejects(save(writer[0],round,changed,pair(2)),/mismo corte/);
        await assert.rejects(save(writer[0],round,round.second,pair(2)),/consecutiva/);
        await assert.rejects(save(writer[0],round,{...round.first,as_of:iso(locks-1811)},pair(2)),/secuencia/);
      }
      const batch = await db.query(`SELECT encode(snapshot_hash,'hex') AS hash FROM synthetic_pairs
        WHERE market_id=$1 AND revision=$2`,[round.id,revision]);
      for (const [i,receipt] of receipts.entries()) {
        assert.deepEqual(Object.keys(receipt).sort(),["commitment","id","revision"]);
        assert.equal(receipt.revision,revision);
        assert.equal(batch.rows[0].hash,runSyntheticForecast(snapshot,pair(revision)[i]).snapshot_hash);
        await assert.rejects(sign(writer[0],receipt.id,1-i),/inválido/);
        const before = rpc.sends;
        if (round === btc && revision === 2 && i === 0) {
          rpc.loseReply = true;
          await assert.rejects(sign(writer[0],receipt.id,i),/Respuesta perdida/);
          assert.equal(rpc.sends,before+1);
        }
        const attempts = await Promise.allSettled(writer.map(c => sign(c,receipt.id,i)));
        for (const result of attempts) {
          if (result.status === "rejected") assert.match(result.reason.message,/concurrente/);
        }
        assert.equal(rpc.sends,before+1);
        const tx = await sign(writer[0],receipt.id,i);
        assert.ok(attempts.some(a => a.status === "fulfilled" && a.value === tx));
        assert.equal(rpc.sends,before+1);
        if (revision === 1) {
          await verifyPrediction(verifier[0],receipt.id);
          await assert.rejects(open(opener[0],receipt.id),/no revelable/);
          if (i === 0) {
            // Ocelote ya puede revisar. El rechazo de Quetzal revierte ambos escritos.
            const sealed = await count(db,"prediction_secrets");
            await assert.rejects(save(writer[0],round,round.second,pair(2)),/consecutiva/);
            assert.equal(await count(db,"prediction_secrets"),sealed);
            assert.equal(await count(db,"predictions"),sealed);
          }
        }
      }
      if (revision === 2) await assert.rejects(save(writer[0],round,round.first,pair(1)),/secuencia/);
    }
  }

  assert.equal(await count(db,"synthetic_pairs"),8);
  assert.equal(await count(db,"prediction_secrets"),16);
  const unique = await db.query(`SELECT count(DISTINCT substring(sealed from 2 for 384))::int AS wrapped,
    count(DISTINCT substring(sealed from 386 for 12))::int AS nonces FROM prediction_secrets`);
  assert.deepEqual(unique.rows[0],{wrapped:16,nonces:16});
  assert.equal(await count(db,"prediction_reveals"),0);
  assert.equal(await count(db,"predictions WHERE commit_status='pending' AND commit_tx IS NOT NULL"),8);
  assert.equal(keyRequests,0);
  assert.equal(rpc.sends,16);
  t.diagnostic("4 rondas, 8 cortes, 16 envíos al doble local, 8 pendientes y 0 aperturas");

  ({db,writer,verifier,opener} = await lab.restart());
  for (const round of rounds) {
    const resumed = await save(writer[0],round,round.second,pair(2));
    assert.deepEqual(resumed,stored.get(round.id));
  }
  await db.query("SELECT pg_sleep(greatest(0,$1 - extract(epoch FROM clock_timestamp())))",[locks]);
  await assert.rejects(save(writer[0],btc,btc.second,pair(3)),/no elegible/);
  const late = runSyntheticForecast(btc.second,pair(3)[0]).payload;
  await assert.rejects(storePrediction(writer[0],late,publicKey),/no admite/);
  assert.equal(rpc.sends,16);
  const rows = (await db.query(`SELECT p.id,p.market_id,p.agent_id,p.commit_tx,p.revision,
    encode(p.commitment,'hex') AS hash FROM predictions p ORDER BY p.revision`)).rows;
  const latest = rows.filter(p => p.revision === 2);
  assert.equal(latest.length,8);
  for (const p of rows) {
    await assert.rejects(open(opener[0],p.id),/no revelable/);
    await assert.rejects(latestAttempt(opener[0],p.market_id,p.agent_id,"reveal"),/conciliar/);
  }

  const target = latest[0];
  const other = latest.find(p => p.agent_id === target.agent_id && p.market_id !== target.market_id);
  const original = rpc.transactions.get(target.commit_tx);
  rpc.transactions.delete(target.commit_tx);
  await assert.rejects(verifyPrediction(verifier[0],target.id),/Sin evidencia/);
  rpc.transactions.set(target.commit_tx,rpc.transactions.get(other.commit_tx));
  await assert.rejects(verifyPrediction(verifier[0],target.id),/Firma inesperada/);
  rpc.transactions.set(target.commit_tx,{...original,blockTime:locks});
  await assert.rejects(verifyPrediction(verifier[0],target.id),/fuera de ventana/);
  const corrupted = Buffer.from(original.transaction[0],"base64");
  corrupted[65] ^= 1; // Segunda firma, conservando el identificador de la primera.
  rpc.transactions.set(target.commit_tx,{...original,transaction:[corrupted.toString("base64"),"base64"]});
  await assert.rejects(verifyPrediction(verifier[0],target.id),/Firma inválida/);
  rpc.transactions.set(target.commit_tx,original);
  assert.equal(await count(db,"predictions WHERE commit_status='pending'"),8);

  rpc.time = locks-1;
  for (const p of latest) {
    const index = pair(2).findIndex(a => a.agent.id === p.agent_id);
    const id = await latestAttempt(verifier[0],p.market_id,p.agent_id,"verify");
    assert.equal(id,p.id);
    assert.equal(await sign(writer[0],id,index),p.commit_tx);
    const checks = await Promise.all(verifier.map(c => verifyPrediction(c,id)));
    assert.deepEqual(checks[0],checks[1]);
    assert.equal(checks[0].tx,p.commit_tx);
    assert.equal(checks[0].slot,String(rpc.transactions.get(p.commit_tx).slot));
    assert.equal(await latestAttempt(opener[0],p.market_id,p.agent_id,"reveal"),p.id);
    await assert.rejects(open(opener[0],id),/Cierre sin confirmar/);
  }
  assert.equal(rpc.sends,16);
  t.diagnostic("Reinicio 1, 8 firmas conciliadas sin reenvío. Evidencia inválida y revisión tardía rechazadas");

  rpc.time = locks;
  for (const p of rows.filter(p => p.revision === 1)) {
    await assert.rejects(open(opener[0],p.id),/no revelable/);
  }
  const index = pair(2).findIndex(a => a.agent.id === target.agent_id);
  const address = await signerAddress(agents[index].publicKey);
  const [pda] = await commitmentPda(target.market_id,address);
  const account = rpc.accounts.get(pda);
  const [cross] = await commitmentPda(other.market_id,address);
  assert.ok(rpc.accounts.has(cross));
  // Alterar solo el mercado conserva el formato y el bump de la cuenta esperada.
  const mismatched = Buffer.from(account);
  rpc.accounts.get(cross).copy(mismatched,8,8,40);
  rpc.accounts.set(pda,mismatched);
  await assert.rejects(open(opener[0],target.id),/otro mercado/);
  rpc.accounts.set(pda,account);
  account[72] ^= 1;
  await assert.rejects(open(opener[0],target.id),/compromiso inconsistente/);
  account[72] ^= 1;
  assert.equal(keyRequests,0);
  await assert.rejects(revealPrediction(opener[0],target.id,() => {throw new Error("Sin clave");}),/Sin clave/);
  assert.equal(await count(db,"prediction_reveals"),0);
  for (const p of latest) {
    const results = await Promise.all(opener.map(c => open(c,p.id)));
    for (const r of results) assert.deepEqual(r,{id:p.id,revision:2,revealed:true});
  }

  ({db,writer,verifier,opener} = await lab.restart());
  for (const p of latest) await open(opener[0],p.id);
  assert.equal(await count(db,"predictions WHERE commit_status='confirmed'"),16);
  assert.equal(await count(db,"predictions"),16);
  assert.equal(await count(db,"prediction_reveals"),8);
  const revealed = await db.query(`SELECT prediction_id,payload_canonical,salt FROM prediction_reveals`);
  const salts = new Set();
  for (const row of revealed.rows) {
    const p = latest.find(r => r.id === row.prediction_id);
    assert.ok(p);
    const assignment = pair(2).find(a => a.agent.id === p.agent_id);
    const snapshot = rounds.find(r => r.id === p.market_id).second;
    const expected = runSyntheticForecast(snapshot,assignment);
    assert.ok(canonicalJson(expected.payload) === row.payload_canonical);
    assert.ok(computeCommitment(expected.payload,row.salt.toString("hex")) === p.hash);
    salts.add(row.salt.toString("hex"));
    row.salt.fill(0);
  }
  assert.equal(salts.size,8);
  salts.clear();
  assert.equal(rpc.sends,16);
  t.diagnostic("Reinicio 2, 8 aperturas exclusivas de revisión 2, 8 sales distintas y 8 compromisos reproducidos");
});

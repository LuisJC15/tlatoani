import "./offline.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { canonicalize } from "@tlatoani/protocol-types";
import { signerAddress } from "@tlatoani/arena-client";
import { syntheticRpc } from "../../arena-client/scripts/synthetic-rpc.mjs";
import { laboratory, pair, seedRounds } from "./agent-lab.mjs";
import { storeSyntheticPair } from "../src/agent-pair.ts";
import { submitStored } from "../src/submit.ts";
import { verifyPrediction } from "../src/verify.ts";
import { revealPrediction } from "../src/reveal.ts";
import { resolveSynthetic, scoreSynthetic } from "../src/synthetic-resolution.ts";

const signer = () => crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
const states = scores => scores.map(s => s.state);

// Vectores independientes del camino de precios y de las decisiones de los agentes.
// Se registra el hash antes de pronosticar. Nunca se adjunta el dato a la ronda.
async function pin(db,id,units) {
  const {rows:[m]} = await db.query(`SELECT resolution_spec AS spec,encode(spec_hash,'hex') AS hash
    FROM markets WHERE id=$1`,[id]);
  const raw = Object.freeze({v:1,market_id:id,source:m.spec.source,series_id:m.spec.series_id,
    observed_at:m.spec.observe_at,spec_hash:m.hash,units});
  const digest = createHash("sha256").update(canonicalize(raw)).digest();
  await db.query("INSERT INTO synthetic_events(market_id,ocelote,quetzal,digest) VALUES($1,$2,$3,$4)",
    [id,...pair(1).map(a => a.agent.id),digest]);
  return raw;
}

test("4.5 · resolución y Brier de ambas estrategias en PostgreSQL aislado", async t => {
  const {publicKey,privateKey} = generateKeyPairSync("rsa",{modulusLength:3072});
  const [authority,...agents] = await Promise.all([signer(),signer(),signer()]);
  const rpc = await syntheticRpc(await signerAddress(authority.publicKey));
  const lab = await laboratory(t,{scoring:true});
  let {db,writer,verifier,opener,resolver} = lab.sessions;
  const {rounds,locks} = await seedRounds(db,rpc,agents,{resolveDelay:2,publicVector:true});
  const [btc,eth] = rounds;
  const resolve = (id,raw) => resolveSynthetic(resolver[0],id,raw);
  const score = id => scoreSynthetic(resolver[0],id);
  const total = async () => (await db.query("SELECT count(*)::int AS n FROM synthetic_brier")).rows[0].n;

  // Dos controles sin predicciones. Uno queda resuelto y el otro se anula.
  const empty = randomUUID(), voided = randomUUID();
  for (const id of [empty,voided]) {
    const {rows:[m]} = await db.query("SELECT encode(spec_hash,'hex') AS hash FROM markets WHERE id=$1",[btc.id]);
    const pda = await rpc.market(id,rpc.time-3600,locks,m.hash);
    await db.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
      resolves_at,resolution_spec,spec_hash,status,onchain_pda)
      SELECT $1,season_id,question,category,opens_at,locks_at,observe_at,resolves_at,
        resolution_spec,spec_hash,status,$2 FROM markets WHERE id=$3`,[id,pda,btc.id]);
  }
  const control = await pin(db,empty,500);
  const cancelled = await pin(db,voided,501);
  const raw = new Map();
  for (const [i,{id}] of rounds.entries()) raw.set(id,await pin(db,id,[501,500,499,502][i]));

  await assert.rejects(writer[0].query("SELECT 1 FROM synthetic_events"),{code:"42501"});
  await assert.rejects(resolver[0].query("SELECT 1 FROM prediction_secrets"),{code:"42501"});
  await assert.rejects(resolve(btc.id,raw.get(btc.id)),/Todavía/);
  assert.deepEqual(states(await score(btc.id)),["unresolved","unresolved"]);
  assert.equal(await total(),0);

  const finals = new Map();
  for (const {id,first,second} of rounds) {
    for (const [revision,snapshot] of [[1,first],[2,second]]) {
      const receipts = await storeSyntheticPair(writer[0],id,snapshot,pair(revision),publicKey);
      for (const [i,receipt] of receipts.entries()) {
        await submitStored(writer[0],receipt.id,{authority,agent:agents[i]});
        if (revision === 1) await verifyPrediction(verifier[0],receipt.id);
      }
      if (revision === 2) finals.set(id,receipts);
    }
  }
  await assert.rejects(resolve(btc.id,raw.get(btc.id)),/Todavía/);
  await db.query("SELECT pg_sleep(greatest(0,$1 - extract(epoch FROM clock_timestamp())))",[locks]);
  rpc.time = locks;
  await assert.rejects(resolve(btc.id,raw.get(btc.id)),/Todavía/);
  await db.query("SELECT pg_sleep(greatest(0,extract(epoch FROM resolves_at-clock_timestamp()))) FROM markets WHERE id=$1",[btc.id]);
  assert.deepEqual(states(await score(btc.id)),["unresolved","unresolved"]);
  await assert.rejects(resolve(btc.id,raw.get(eth.id)),/incompatible/);
  await assert.rejects(resolve(btc.id,{...raw.get(btc.id),units:499}),/registro inicial/);
  await assert.rejects(resolve(btc.id,null),/observación/);
  assert.equal((await db.query("SELECT id FROM resolutions")).rowCount,0);

  await resolve(empty,control);
  assert.deepEqual(states(await score(empty)),["missing","missing"]);
  await db.query(`INSERT INTO resolutions(market_id,attempt,status,source,fetched_at,resolver_version,void_reason)
    VALUES ($1,1,'voided','tlatoani_fixture',clock_timestamp(),'control','Prueba local')`,[voided]);
  await db.query("UPDATE markets SET status='voided' WHERE id=$1",[voided]);
  await assert.rejects(resolve(voided,cancelled),/previa incompatible/);
  await assert.rejects(score(voided),/previa incompatible/);

  const results = new Map();
  for (const [i,{id}] of rounds.entries()) {
    const [left,right] = await Promise.all(resolver.map(c => resolveSynthetic(c,id,raw.get(id))));
    assert.equal(left,right);
    assert.equal(await resolve(id,raw.get(id)),left);
    results.set(id,left);
    const {rows:[r]} = await db.query(`SELECT outcome_yes,raw_payload,encode(raw_payload_sha256,'hex') AS digest
      FROM current_resolutions WHERE id=$1`,[left]);
    assert.equal(r.outcome_yes,[true,false,false,true][i]);
    assert.deepEqual(r.raw_payload,raw.get(id));
    assert.equal(r.digest,createHash("sha256").update(canonicalize(r.raw_payload)).digest("hex"));
    assert.deepEqual(states(await score(id)),["pending","pending"]);
    await assert.rejects(resolve(id,{...raw.get(id),units:495}),/registro inicial/);
    for (const receipt of finals.get(id)) await verifyPrediction(verifier[0],receipt.id);
    assert.deepEqual(states(await score(id)),["unrevealed","unrevealed"]);
  }
  assert.equal(await total(),0);
  t.diagnostic("2 SÍ y 2 NO con gt, igualdad incluida. Faltantes, anulaciones y revisiones pendientes sin Brier");

  const expected = new Map();
  for (const {id} of rounds) {
    const [first,second] = finals.get(id);
    await revealPrediction(opener[0],first.id,() => privateKey);
    assert.deepEqual(states(await score(id)),["scored","unrevealed"]);
    await revealPrediction(opener[0],second.id,() => privateKey);
    const [left,right] = await Promise.all(resolver.map(c => scoreSynthetic(c,id)));
    assert.deepEqual(left,right);
    assert.deepEqual(states(left),["scored","scored"]);
    assert.deepEqual(left.map(s => s.prediction),[first.id,second.id]);
    assert.ok(left.every(s => s.resolution === results.get(id)));
    expected.set(id,left);
  }
  assert.equal(await total(),8);
  const stale = (await db.query("SELECT id FROM predictions WHERE revision=1 AND market_id=$1",[btc.id])).rows[0];
  await assert.rejects(resolver[0].query("INSERT INTO synthetic_brier VALUES ($1,$2,0.25)",
    [stale.id,results.get(btc.id)]),{code:"23503"});
  const {rows:[tx]} = await db.query("SELECT commit_tx FROM predictions WHERE id=$1",[finals.get(btc.id)[0].id]);
  const wire = rpc.transactions.get(tx.commit_tx);
  rpc.transactions.delete(tx.commit_tx);
  await assert.rejects(score(btc.id),/Sin evidencia/);
  rpc.transactions.set(tx.commit_tx,wire);

  ({db,resolver} = await lab.restart());
  for (const {id} of rounds) {
    assert.equal(await resolve(id,raw.get(id)),results.get(id));
    assert.deepEqual(await score(id),expected.get(id));
  }
  // Cálculo independiente con numeric de PostgreSQL, sin aritmética binaria.
  const audited = await db.query(`SELECT f.agent_id,count(*)::int AS scored FROM synthetic_brier s
    JOIN final_predictions f ON f.id=s.prediction_id
    JOIN current_resolutions r ON r.id=s.resolution_id AND r.market_id=f.market_id
    WHERE r.status='resolved' AND f.revision=2 AND s.brier=
      power(f.p_yes_bps::numeric/10000 - r.outcome_yes::integer,2)
    GROUP BY f.agent_id`);
  assert.equal(audited.rowCount,2);
  const summary = await db.query(`SELECT r.observed_value::text AS units,r.outcome_yes,
      v.model_id,f.p_yes_bps,s.brier::text FROM synthetic_brier s
    JOIN final_predictions f ON f.id=s.prediction_id
    JOIN agent_versions v ON v.id=f.agent_version_id
    JOIN current_resolutions r ON r.id=s.resolution_id
    ORDER BY f.market_id,v.model_id`);
  assert.deepEqual(summary.rows.map(r => r.brier),[
    "0.38440000","0.22600516","0.31550689","0.25000000",
    "0.26666896","0.24700900","0.33640000","0.23961025",
  ]);
  for (const r of summary.rows) {
    t.diagnostic([r.units,r.outcome_yes ? "SÍ" : "NO",r.model_id,r.p_yes_bps+" bps",r.brier].join(" · "));
  }
  assert.ok(audited.rows.every(r => r.scored===4));
  // Cada participante tiene cuatro pronósticos puntuados y un control sin predicción.
  // El control anulado queda fuera. Nunca se imputa un Brier a la ausencia.
  const coverage = await db.query(`SELECT a.id,count(*)::int AS resolved,
      count(s.prediction_id)::int AS scored,count(*) FILTER(WHERE f.id IS NULL)::int AS missing
    FROM synthetic_events e JOIN current_resolutions r ON r.market_id=e.market_id
    JOIN agents a ON a.id IN (e.ocelote,e.quetzal)
    LEFT JOIN final_predictions f ON f.market_id=e.market_id AND f.agent_id=a.id
    LEFT JOIN synthetic_brier s ON s.prediction_id=f.id AND s.resolution_id=r.id
    WHERE r.status='resolved' GROUP BY a.id`);
  assert.equal(coverage.rowCount,2);
  assert.ok(coverage.rows.every(r => r.resolved===5 && r.scored===4 && r.missing===1));
  assert.equal(await total(),8);
  assert.equal((await db.query("SELECT id FROM resolutions")).rowCount,6);
  assert.equal((await db.query("SELECT 1 FROM season_standings")).rowCount,0);
  assert.equal((await db.query("SELECT 1 FROM prediction_scores")).rowCount,0);
  assert.equal(rpc.sends,16);

  // Inyección exclusiva del administrador del clúster efímero. No sobrescribir conflictos.
  await db.query("UPDATE synthetic_events SET digest=sha256('incompatible') WHERE market_id=$1",[rounds[2].id]);
  await assert.rejects(score(rounds[2].id),/sin evidencia reproducible/);
  await db.query("UPDATE synthetic_brier SET brier=0 WHERE prediction_id=$1",[finals.get(btc.id)[0].id]);
  await assert.rejects(score(btc.id),/Brier previo incompatible/);
  await db.query(`INSERT INTO resolutions(market_id,attempt,status,outcome_yes,observed_value,source,
    fetched_at,resolver_version,supersedes_attempt,correction_reason)
    VALUES($1,2,'resolved',true,510,'tlatoani_fixture',clock_timestamp(),'control',1,'Prueba local')`,[eth.id]);
  await assert.rejects(score(eth.id),/previa incompatible/);
  await assert.rejects(resolve(eth.id,raw.get(eth.id)),/previa incompatible/);
  t.diagnostic("8 Brier finales verificados por SQL, 4 por agente. Reinicio sin duplicados y conflictos rechazados");
});

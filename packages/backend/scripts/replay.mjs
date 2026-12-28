// Prueba optativa con PostgreSQL efímero y lecturas públicas de devnet.
import { generateKeyPairSync, createHash, randomUUID } from "node:crypto";
import { readerExercise } from "./reader.mjs";
import { recoveryExercise } from "./restart.mjs";
import { renameSync, writeFileSync } from "node:fs";
import { reserveSignature } from "../src/submit.ts";
import { seal } from "../src/custody.ts";
import { computeCommitment, canonicalJson } from "@tlatoani/protocol-types";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { promisify } from "node:util";
import { Client } from "pg";
import round from "./round.json" with { type: "json" };
import fixture from "../../arena-client/src/devnet.test.json" with { type: "json" };

const host = mkdtempSync("/tmp/arena-");
const seedOnly = process.argv.includes("--seed-only");
const data = seedOnly ? process.env.ARENA_NEW_CLUSTER : host + "/data";
if (seedOnly) {
  assert.ok(data && process.argv.includes("--reader"));
  mkdirSync(data, {mode:0o700}); // No reutilizar ni sobrescribir PGDATA.
}
const env = { PATH: process.env.PATH, PGHOST: host, PGDATABASE: "postgres",
  PGPORT: "55432", PGUSER: "verifier" };
const cli = async (id, user = env.PGUSER) => {
  const { stdout } = await promisify(execFile)(process.execPath, ["src/cli.ts", "verify", id], {
    env: { ...env, PGUSER: user }, timeout: 75000,
  });
  return JSON.parse(stdout);
};
let db = new Client({ host, port: 55432, user: "postgres", database: "postgres" });
const { market: m, agentId, agentKey, agentConfig, configHash, hashes } = round;
const recovery = process.argv.includes("--restart") ? recoveryExercise(env,m.id,agentId) : null;
const reading = process.argv.includes("--reader");
if (recovery || reading) env.NODE_OPTIONS = "--import=./scripts/archived-rpc.mjs";
const pda = "8YqTWiRZqxKRe5RDo9FswuFSg1UsyZYqi9gcMTHtYPHy";

const proof = process.env.ARENA_ROUND_PROOF
  ? JSON.parse(readFileSync(process.env.ARENA_ROUND_PROOF, "utf8")) : null;
const reader = reading ? readerExercise(host,proof,seedOnly) : null;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const keyId = createHash("sha256").update(publicKey.export({type:"spki",format:"der"})).digest("hex");
const privatePath = host + "/" + keyId + ".pem";
const reveal = async id => {
  const { stdout } = await promisify(execFile)(process.execPath, ["src/cli.ts","reveal",id], {
    env: { ...env, PGUSER:"opener", ARENA_KEY_DIR:host }, timeout:75000,
  });
  return JSON.parse(stdout);
};

async function testStore() {
  writeFileSync(host+"/public.pem",publicKey.export({type:"spki",format:"pem"}));
  const market = randomUUID();
  await db.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
    resolves_at,resolution_spec,spec_hash,status,onchain_pda)
    SELECT $1,season_id,question,category,now()-interval '1 hour',now()+interval '1 hour',
      now()+interval '2 hours',now()+interval '3 hours',
      jsonb_build_object('observe_at',now()+interval '2 hours'),spec_hash,'open','local-only'
    FROM markets WHERE id=$2`,[market,m.id]);
  const input = JSON.stringify({v:1,agent_id:agentId,agent_version:1,config_hash:configHash,
    market_id:market,revision:1,p_yes_bps:5300,rationale:"Prueba local de custodia"});
  const store = () => JSON.parse(execFileSync(process.execPath,["src/cli.ts","store"], {
    env:{...env,PGUSER:"writer",ARENA_PUBLIC_KEY:host+"/public.pem"},input,encoding:"utf8",stdio:"pipe",
  }));
  const stored = store();
  assert.throws(store,/rechazada/);
  const { rows } = await db.query(`SELECT s.sealed, s.key_id, encode(p.commitment,'hex') AS hash
    FROM prediction_secrets s JOIN predictions p ON p.id=s.prediction_id WHERE p.market_id=$1`,[market]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].key_id,keyId);
  assert.equal(rows[0].hash,stored.commitment);
  assert.ok(!rows[0].sealed.includes("Prueba local"));
  await assert.rejects(reveal(stored.id),/rechazada/);
  // La reserva debe comprobar los cambios ocurridos desde la creación del intento.
  const writer = new Client({host,port:55432,user:"writer",database:"postgres"});
  await writer.connect();
  try {
    await writer.query("SET ROLE arena_app");
    const reserve = () => reserveSignature(writer,stored.id,"local-only");
    await writer.query("UPDATE agents SET status='paused' WHERE id=$1",[agentId]);
    await assert.rejects(reserve(),/no elegible/);
    await writer.query("UPDATE agents SET status='active',current_version=2 WHERE id=$1",[agentId]);
    await assert.rejects(reserve(),/no elegible/);
    await writer.query("UPDATE agents SET current_version=1 WHERE id=$1",[agentId]);
    await reserve();
    await assert.rejects(reserve(),/concurrente/);
  } finally {
    await writer.end();
  }
  console.log("OK custodia, agente pausado, versión obsoleta y reserva única");
}

async function replay() {
  await db.connect();
  await db.query(readFileSync(new URL("../../../docs/arena_schema_v0.2.sql", import.meta.url), "utf8"));
  await db.query("CREATE ROLE verifier LOGIN NOINHERIT; GRANT arena_chain TO verifier");
  await db.query(`CREATE ROLE writer LOGIN NOINHERIT; GRANT arena_app TO writer;
    CREATE ROLE opener LOGIN NOINHERIT; GRANT arena_revealer TO opener`);
  await db.query(`WITH owner AS (INSERT INTO users(email) VALUES ('test@example.invalid') RETURNING id)
    INSERT INTO agents(id,owner_id,name,onchain_pubkey) SELECT $1,id,'test',$2 FROM owner`,
    [agentId, agentKey]);
  await db.query(`INSERT INTO agent_versions(agent_id,version,config,config_hash)
    VALUES ($1,1,$2,decode($3,'hex'))`, [agentId, agentConfig, configHash]);
  await db.query(`INSERT INTO seasons(id,slug,name,starts_at,ends_at,rules,rules_hash)
    VALUES ($1,'test','test',$2,$3,'{}',sha256('{}'))`, [m.season_id,m.opens_at,m.resolves_at]);
  await db.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
    resolves_at,resolution_spec,spec_hash,status,onchain_pda)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,decode($10,'hex'),'open',$11)`,
    [m.id,m.season_id,m.question,m.category,m.opens_at,m.locks_at,m.resolution_spec.observe_at,
      m.resolves_at,m.resolution_spec,m.spec_hash,pda]);

  if (reader) await reader.start(db);
  else await testStore();
  // Solo el sembrador reproduce la hora histórica. Se mantienen los triggers del DDL.
  await db.query(`CREATE SCHEMA replay;
    CREATE FUNCTION replay.now() RETURNS timestamptz LANGUAGE sql AS
      $$ SELECT '2026-12-22T22:21:21Z'::timestamptz $$;
    SET search_path = replay, pg_catalog, public`);
  async function insert(revision, receipt) {
    const { rows: [row] } = await db.query(`INSERT INTO predictions
      (agent_id,agent_version_id,market_id,revision,commitment,commit_tx)
      SELECT agent_id,id,$1,$2,decode($3,'hex'),$4 FROM agent_versions RETURNING id`,
      [m.id,revision,hashes[revision-1],receipt.signature]);
    if (proof) {
      const {payload,salt} = revision === 1 ? proof.first : proof.second;
      const envelope = seal(row.id,payload,Buffer.from(salt,"hex"),publicKey);
      assert.ok(envelope.commitment === hashes[revision-1]);
      await db.query("INSERT INTO prediction_secrets(prediction_id,key_id,sealed) VALUES ($1,$2,$3)",
        [row.id,envelope.keyId,envelope.sealed]);
    }
    return row.id;
  }
  const [first,second] = fixture.transactions;
  const one = await insert(1,first);
  await assert.rejects(cli(one,"postgres"), /login dedicado/);
  await assert.rejects(insert(2,second), /consecutiva/);
  const [a,b] = await Promise.all([cli(one),cli(one)]);
  assert.deepEqual(a,b);
  assert.equal(a.slot,String(first.slot));
  console.log(a);
  await reader?.missing();
  if (proof) {
    writeFileSync(privatePath,privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
    // PostgreSQL solo conoce la primera, pero la PDA ya registra la segunda.
    await assert.rejects(reveal(one), error =>
      error.stderr.includes("rechazada") && !error.stderr.includes("reveal_key_requested"));
    assert.equal((await db.query("SELECT 1 FROM prediction_reveals")).rowCount,0);
  }
  // El sembrador marca el caso inválido como fallido tras verificar que el CLI lo dejó pendiente.
  const bad = await insert(2,first);
  await assert.rejects(recovery ? recovery.verify() : cli(bad), /Mensaje distinto/);
  assert.deepEqual((await db.query("SELECT commit_status,commit_slot,committed_at FROM predictions WHERE id=$1",[bad])).rows,
    [{commit_status:"pending",commit_slot:null,committed_at:null}]);
  await db.query("SELECT fail_prediction($1)",[bad]);
  const two = await insert(2,second);
  if (recovery) {
    db = await recovery.interrupt(db);
    const pending = await db.query(`SELECT id,commit_tx,commit_slot,committed_at FROM predictions
      WHERE market_id=$1 AND agent_id=$2 AND commit_status='pending'`,[m.id,agentId]);
    assert.deepEqual(pending.rows,[{id:two,commit_tx:second.signature,commit_slot:null,committed_at:null}]);
    await assert.rejects(recovery.reveal(),error => error.stderr.includes("rechazada") &&
      !error.stderr.includes("reveal_key_requested"));
    console.log("OK reinicio 1, proceso interrumpido antes del COMMIT, firma conservada y pendiente");
  }
  const result = recovery ? await recovery.verify() : await cli(two);
  assert.deepEqual(await cli(two),result);
  console.log(result);
  const saved = await db.query(`SELECT revision,commit_tx,commit_slot,committed_at FROM predictions
    WHERE commit_status='confirmed' ORDER BY revision`);
  assert.deepEqual(saved.rows,fixture.transactions.map((t,i) => ({
    revision:i+1,commit_tx:t.signature,commit_slot:String(t.slot),committed_at:new Date(t.blockTime*1000),
  })));
  assert.deepEqual((await db.query("SELECT id FROM final_predictions")).rows,[{id:two}]);
  console.log(recovery || reading ? "OK PostgreSQL + evidencia archivada sin red" : "OK PostgreSQL + devnet");
  await reader?.register(db);
  if (!proof) {
    console.log("Sin comprobante externo. Se omite la prueba de apertura");
    return;
  }
  await db.query("RESET search_path");
  await assert.rejects(reveal(one),/rechazada/);
  await assert.rejects(db.query(`INSERT INTO prediction_reveals(prediction_id,payload_canonical,payload,salt)
    VALUES($1,$2,$3,$4)`,[one,canonicalJson(proof.first.payload),proof.first.payload,
      Buffer.from(proof.first.salt,"hex")]), /obsoleta/);
  renameSync(privatePath,privatePath+".offline");
  await assert.rejects(recovery ? recovery.reveal() : reveal(two), /reveal_key_requested/);
  assert.equal((await db.query("SELECT 1 FROM prediction_reveals")).rowCount,0);
  renameSync(privatePath+".offline",privatePath);
  const [left,right] = await Promise.all([recovery ? recovery.reveal() : reveal(two),reveal(two)]);
  assert.deepEqual(left,right);
  if (recovery) {
    const state = async () => (await db.query(`SELECT p.id,p.revision,p.commit_status,p.commit_tx,
        p.commit_slot,p.committed_at::text,p.commitment,s.key_id,sha256(s.sealed) AS fingerprint,r.revealed_at::text
      FROM predictions p JOIN prediction_secrets s ON s.prediction_id=p.id
      LEFT JOIN prediction_reveals r ON r.prediction_id=p.id WHERE p.market_id=$1 ORDER BY p.id`,[m.id])).rows;
    const before = await state();
    assert.equal(before.length,3); // dos confirmaciones y un intento fallido de la prueba
    db = await recovery.restart(db);
    assert.deepEqual(await recovery.verify(),result);
    assert.deepEqual(await recovery.reveal(),left);
    assert.ok(JSON.stringify(await state()) === JSON.stringify(before));
    console.log("OK reinicio 2, firmas, slots, tiempos, cifrados y apertura conservados");
  } else assert.deepEqual(await reveal(two),left);
  const revealed = await db.query("SELECT prediction_id,payload,salt FROM prediction_reveals");
  assert.equal(revealed.rowCount,1);
  const [record] = revealed.rows;
  assert.equal(record.prediction_id,two);
  assert.ok(computeCommitment(record.payload,record.salt.toString("hex")) === hashes[1]);
  if (reader) {
    rmSync(privatePath);
    if (!seedOnly) await reader.verified(db);
  }
  console.log("OK reveal concurrente e idempotente, solo revisión 2 y hash verificado");
}

execFileSync("initdb",["-D",data,"-U","postgres","--auth-local=trust","--auth-host=reject","--no-locale","-E","UTF8"]);
execFileSync("pg_ctl",["-D",data,"-l",host+"/log","-o","-k "+host+" -h '' -p 55432 -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0","start"]);
try {
  await replay();
  if (seedOnly) {
    await db.query("RESET search_path; DROP FUNCTION replay.now(); DROP SCHEMA replay");
  } else if (reader) {
    // Reinicio físico del mismo directorio. No repetir la siembra ni la verificación.
    db = await reader.restart(db, recoveryExercise(env,m.id,agentId).restart);
    await reader.persisted(db);
    if (process.argv.includes("--preview")) await reader.preview();
  }
} finally {
  await db.end();
  execFileSync("pg_ctl",["-D",data,"-m","fast","stop"]);
  try {
    if (reader && !process.argv.includes("--preview")) await reader.offline();
  } finally {
    await reader?.close();
    rmSync(host,{recursive:true});
  }
}

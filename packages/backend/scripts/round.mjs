// Entorno descartable. Solo --send-devnet habilita las tres transacciones de la demostración.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { ARENA_PROGRAM, devnetRound, prepareDevnetTransaction } from "@tlatoani/arena-client";
import { computeCommitment, computeConfigHash, computeSpecHash, MarketSchema } from "@tlatoani/protocol-types";
import { storePrediction } from "../src/custody.ts";
import { submitStored } from "../src/submit.ts";
import { verifyPrediction } from "../src/verify.ts";
import { revealPrediction } from "../src/reveal.ts";

const [, , mode, file] = process.argv;
if (!(mode === "--local" && process.argv.length === 3 ||
      mode === "--send-devnet" && file && process.argv.length === 4)) {
  throw new Error("Usa --local o --send-devnet <archivo de autoridad de prueba>");
}
const live = mode === "--send-devnet";
const host = mkdtempSync("/tmp/arena-");
const data = host + "/data";
const sessions = [];
const report = info => console.log(JSON.stringify(info, (_,v) => typeof v === "bigint" ? String(v) : v));
let stage = "postgres";

async function connect(user, role) {
  const db = new Client({host,port:55432,user,database:"postgres",statement_timeout:10000});
  await db.connect();
  sessions.push(db);
  if (role) await db.query("SET ROLE " + role);
  return db;
}

async function readRpc(read) {
  for (let i=0; ; i++) {
    try { return await read(); }
    catch (error) {
      if (error.context?.statusCode !== 429 || i >= 2) throw error;
      await delay(5000 * (i+1));
    }
  }
}

async function run() {
  const admin = await connect("postgres");
  await admin.query(readFileSync(new URL("../../../docs/arena_schema_v0.2.sql",import.meta.url),"utf8"));
  await admin.query(`CREATE ROLE writer LOGIN NOINHERIT; GRANT arena_app TO writer;
    CREATE ROLE verifier LOGIN NOINHERIT; GRANT arena_chain TO verifier;
    CREATE ROLE opener LOGIN NOINHERIT; GRANT arena_revealer TO opener;
    CREATE ROLE curator LOGIN NOINHERIT; GRANT arena_curator TO curator;`);
  const app = await connect("writer","arena_app");
  const chain = await connect("verifier","arena_chain");
  const revealer = await connect("opener","arena_revealer");
  const curator = await connect("curator","arena_curator");
  const keys = generateKeyPairSync("rsa",{modulusLength:3072});
  stage = "preflight";
  const net = live ? await devnetRound(file) : null;
  const agent = randomUUID();
  const config = {template:"forecaster_v1",model_id:"synthetic_devnet_v1",instructions:"Secuencia fija sin inferencia."};
  const configHash = computeConfigHash(config);
  const start = net ? Number(await net.now()) : Math.floor(Date.now()/1000);
  assert.ok(Math.abs(start-Date.now()/1000)<20);
  const close = start + (live ? 100 : 4);
  const iso = t => new Date(t*1000).toISOString().replace(".000Z","Z");
  const spec = {source:"tlatoani_fixture",series_id:"synthetic_v1",observe_at:iso(close+30),
    comparison:"gt",threshold:50,scale:0,void_after_hours:1};
  const m = MarketSchema.parse({id:randomUUID(),season_id:randomUUID(),status:"draft",category:"macro",
    question:"¿Superará 50 el indicador sintético?",description:"Ejercicio técnico sin puntuación.",
    opens_at:iso(start-1),created_at:iso(start-1),locks_at:iso(close),resolves_at:iso(close+60),
    resolution_spec:spec,spec_hash:computeSpecHash(spec)});
  report({mode,market:m.id,locksAt:m.locks_at,agent:net?.agentKey,program:net && ARENA_PROGRAM,
    digest:net?.digest,beforeLamports:net?.before});
  stage = "seed";
  await admin.query("INSERT INTO users(email) VALUES ('synthetic@example.invalid')");
  await app.query(`INSERT INTO agents(id,owner_id,name,onchain_pubkey)
    SELECT $1,id,'Sintetico',$2 FROM users`,[agent,net?.agentKey ?? "local"]);
  await app.query(`INSERT INTO agent_versions(agent_id,version,config,config_hash)
    VALUES($1,1,$2,decode($3,'hex'))`,[agent,config,configHash]);
  await curator.query(`INSERT INTO seasons(id,slug,name,starts_at,ends_at,rules,rules_hash)
    VALUES($1,'demo','Demo',$2,$3,'{}',sha256('{}'))`,[m.season_id,m.opens_at,m.resolves_at]);
  await curator.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
    resolves_at,resolution_spec,spec_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,decode($10,'hex'))`,
    [m.id,m.season_id,m.question,m.category,m.opens_at,m.locks_at,spec.observe_at,m.resolves_at,spec,m.spec_hash]);
  stage = "create";
  let pda = "local", signature = null;
  if (net) {
    const tx = await prepareDevnetTransaction(net.authority,{kind:"create",market:m});
    signature = tx.signature;
    report({prepared:"create",signature});
    const receipt = await tx.sendAndConfirm();
    const account = await readRpc(() => net.client.getMarket(m.id));
    assert.ok(account && account.specHash === m.spec_hash && account.locksAt === BigInt(close)
      && account.observeAt === BigInt(close+30));
    pda = account.address;
    report({created:pda,...receipt});
  }
  await chain.query("UPDATE markets SET status='open',onchain_pda=$2,onchain_tx=$3 WHERE id=$1",
    [m.id,pda,signature]);
  const predict = revision => storePrediction(app,{
    v:1,agent_id:agent,agent_version:1,market_id:m.id,config_hash:configHash,revision,
    p_yes_bps:revision === 1 ? 6100 : 6700,rationale:"Dato ficticio sin inferencia.",
  },keys.publicKey);
  const reveal = id => revealPrediction(revealer,id,() => keys.privateKey);
  const ids = [];
  for (const revision of [1,2]) {
    stage = "store-" + revision;
    const stored = await predict(revision);
    ids.push(stored.id);
    assert.equal((await chain.query("SELECT 1 FROM predictions WHERE id=$1 AND commit_tx IS NULL",[stored.id])).rowCount,1);
    await assert.rejects(predict(revision));
    if (!net) {
      await assert.rejects(predict(2),/consecutiva/);
      await assert.rejects(reveal(stored.id),/no revelable/);
      await delay(Math.max(0,close*1000-Date.now()+100));
      await assert.rejects(predict(2),/no admite/);
      report({local:"custodia, duplicado, salto, revelación pendiente y cierre comprobados"});
      return;
    }
    stage = "submit-" + revision;
    try {
      report({revision,submitted:await submitStored(app,stored.id,net)});
    } catch (error) {
      const {rows:[pending]} = await app.query("SELECT commit_tx FROM predictions WHERE id=$1",[stored.id]);
      if (!pending.commit_tx) throw error;
      report({reconcile:pending.commit_tx});
    }
    stage = "verify-" + revision;
    const verified = await readRpc(() => verifyPrediction(chain,stored.id));
    assert.equal(await submitStored(app,stored.id,net),verified.tx);
    report({...verified,commitment:stored.commitment});
    await assert.rejects(reveal(stored.id),/no revelable/);
  }
  stage = "close";
  const deadline = Date.now()+150000;
  while (true) {
    const clock = await readRpc(net.now);
    if (clock >= BigInt(close) && Date.now() >= close*1000) {
      report({finalizedClock:clock});
      break;
    }
    if (Date.now() > deadline) throw new Error("Timeout");
    await delay(Math.max(1000,Math.min(10000,(close-Number(clock))*1000)));
  }
  const locked = await chain.query(`UPDATE markets SET status='locked' WHERE id=$1 AND now() >= locks_at`,[m.id]);
  assert.equal(locked.rowCount,1);
  await assert.rejects(predict(3),/no admite/);
  stage = "late-simulation";
  const before = await readRpc(() => net.client.getCommitment(m.id,net.agentKey));
  assert.equal(before.revision,2);
  await assert.rejects(prepareDevnetTransaction(net.authority,{
    kind:"revise",revision:3,marketId:m.id,agent:net.agent,commitmentHash:randomBytes(32).toString("hex"),
  }), error => {
    const ix = error.cause?.InstructionError;
    return Number(ix?.[0]) === 0 && Number(ix?.[1]?.Custom) === 6004;
  });
  assert.deepEqual(await readRpc(() => net.client.getCommitment(m.id,net.agentKey)),before);
  report({commitmentPda:before.address,simulation:"MarketLocked",code:6004,sent:false});
  stage = "reveal";
  await assert.rejects(reveal(ids[0]),/no revelable/);
  const result = await readRpc(() => reveal(ids[1]));
  assert.deepEqual(await readRpc(() => reveal(ids[1])),result);
  const opened = await revealer.query("SELECT prediction_id,payload,salt FROM prediction_reveals");
  assert.equal(opened.rowCount,1);
  const [row] = opened.rows;
  assert.ok(row.prediction_id === ids[1] && computeCommitment(row.payload,row.salt.toString("hex")) === before.commitmentHash);
  report({...result,hashVerified:true,afterLamports:await readRpc(net.balance)});
}

execFileSync("initdb",["-D",data,"-U","postgres","--auth=trust","--no-locale","-E","UTF8"]);
execFileSync("pg_ctl",["-D",data,"-l",host+"/log","-o","-k "+host+" -h '' -p 55432 -c log_min_error_statement=panic","start"]);
try {
  await run();
} catch (error) {
  report({failed:stage,code:error.context?.statusCode ?? error.code ?? error.name});
  process.exitCode=1;
} finally {
  await Promise.all(sessions.map(db => db.end()));
  execFileSync("pg_ctl",["-D",data,"-m","fast","stop"]);
  rmSync(host,{recursive:true});
}

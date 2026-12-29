import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { canonicalize, computeSpecHash } from "@tlatoani/protocol-types";
import { signerAddress } from "@tlatoani/arena-client";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { example, markets } from "../../synthetic-scenarios/src/fixture.ts";
import { ocelote, quetzal } from "../../synthetic-scenarios/src/strategy-fixture.ts";

export const pair = revision => [ocelote,quetzal].map(a => ({...a,revision}));
export const iso = seconds => new Date(seconds*1000).toISOString().replace(".000Z","Z");

export async function laboratory(t, {scoring=false} = {}) {
  process.umask(0o077);
  const host = mkdtempSync("/tmp/arena-pair-");
  const data = host+"/data";
  const run = (bin,...args) => execFileSync(bin,["-D",data,...args],{
    env:{PATH:process.env.PATH,LC_ALL:"C"},stdio:"pipe",
  });
  const clients = [];
  async function stop() {
    await Promise.all(clients.splice(0).map(c => c.end()));
    if (existsSync(data+"/postmaster.pid")) run("pg_ctl","-w","-m","fast","stop");
  }
  async function connect(user,role) {
    const c = new Client({host,port:55432,user,database:"postgres",ssl:false,statement_timeout:30000});
    await c.connect();
    clients.push(c);
    if (role) await c.query("SET ROLE "+role);
    return c;
  }
  let lastStart;
  async function start() {
    run("pg_ctl","-w","-l",host+"/pg.log","-o","-k "+host+
      " -h '' -p 55432 -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0","start");
    const db = await connect("postgres");
    const {rows:[{started}]} = await db.query("SELECT pg_postmaster_start_time()::text AS started");
    assert.notEqual(started,lastStart);
    lastStart = started;
    return db;
  }
  const roles = {writer:"arena_app",verifier:"arena_chain",opener:"arena_revealer"};
  if (scoring) roles.resolver = "lab_scorer";
  async function sessions(db) {
    const workers = {};
    for (const [user,role] of Object.entries(roles)) {
      workers[user] = await Promise.all([connect(user,role),connect(user,role)]);
    }
    return {db,...workers};
  }
  t.after(async () => {
    await stop();
    rmSync(host,{recursive:true});
  });
  run("initdb","-U","postgres","--auth-local=trust","--auth-host=reject","--no-locale","-E","UTF8");
  const db = await start();
  for (const file of ["../../../docs/arena_schema_v0.2.sql","./agent-pairs.sql"]) {
    await db.query(readFileSync(new URL(file,import.meta.url),"utf8"));
  }
  if (scoring) await db.query(readFileSync(new URL("./synthetic-brier.sql",import.meta.url),"utf8"));
  for (const [user,role] of Object.entries(roles)) {
    await db.query(`CREATE ROLE ${user} LOGIN NOINHERIT; GRANT ${role} TO ${user}`);
  }
  return {
    sessions:await sessions(db),
    async restart() {
      await stop();
      return sessions(await start());
    },
  };
}

// Reproduce las unidades y volúmenes del vector público 4.2 con los tiempos del
// laboratorio. Los resultados de control proceden de otra fuente y no de la semilla.
function replaySeries(profile,market_id,opens,locks) {
  const series = generateScenario({...example,profile,market_id},new Uint8Array(32).fill(17));
  const shift = date => iso(opens+(Date.parse(date)-Date.parse(example.opens_at))/1000);
  return {...series,opens_at:iso(opens),locks_at:iso(locks),
    observations:series.observations.map(p => ({...p,
      observed_at:shift(p.observed_at),available_at:shift(p.available_at)}))};
}

// El coordinador fija el dato de control antes de los pronósticos.
export async function pin(db,id,units) {
  const {rows:[m]} = await db.query(`SELECT resolution_spec AS spec,encode(spec_hash,'hex') AS hash
    FROM markets WHERE id=$1`,[id]);
  const raw = Object.freeze({v:1,market_id:id,source:m.spec.source,series_id:m.spec.series_id,
    observed_at:m.spec.observe_at,spec_hash:m.hash,units});
  const digest = createHash("sha256").update(canonicalize(raw)).digest();
  await db.query("INSERT INTO synthetic_events(market_id,ocelote,quetzal,digest) VALUES($1,$2,$3,$4)",
    [id,...pair(1).map(a => a.agent.id),digest]);
  return raw;
}

export async function seedLab(db,rpc,agents,age=3600) {
  for (const [i,{agent,version}] of pair(1).entries()) {
    await db.query(`WITH owner AS (INSERT INTO users(email) VALUES ($1) RETURNING id)
      INSERT INTO agents(id,owner_id,name,onchain_pubkey,created_at)
      SELECT $2,id,$3,$4,$5 FROM owner`, [i+"@example.invalid",agent.id,version.config.model_id,
      await signerAddress(agents[i].publicKey),version.created_at]);
    await db.query(`INSERT INTO agent_versions(id,agent_id,version,config,config_hash,created_at)
      VALUES ($1,$2,1,$3,decode($4,'hex'),$5)`,
      [version.id,agent.id,version.config,version.config_hash,version.created_at]);
  }
  const season = randomUUID();
  const {rows:[{now}]} = await db.query("SELECT floor(extract(epoch FROM clock_timestamp()))::int AS now");
  // Margen de ejecución local. Fechas y umbral exclusivos de esta prueba.
  const opens = now-age, locks = now+10;
  rpc.time = now;
  await db.query(`INSERT INTO seasons(id,slug,name,starts_at,ends_at,rules,rules_hash)
    VALUES ($1,'lab','Sintética',$2,$3,'{}',sha256('{}'))`,[season,iso(opens),iso(locks+3600)]);
  return {season,now,opens,locks};
}

export async function addLabMarket(db,rpc,{season,opens,locks},id,profile,threshold,resolveDelay) {
  const spec = {source:"tlatoani_fixture",series_id:"lab_"+profile,observe_at:iso(locks),
    comparison:"gt",threshold,scale:0,void_after_hours:1};
  const hash = computeSpecHash(spec);
  const pda = await rpc.market(id,opens,locks,hash);
  await db.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
    resolves_at,resolution_spec,spec_hash,status,onchain_pda)
    VALUES ($1,$2,'Prueba sintética de custodia','crypto',$3,$4,$4,$5,$6,decode($7,'hex'),'open',$8)`,
    [id,season,iso(opens),iso(locks),iso(locks+resolveDelay),spec,hash,pda]);
}

export async function seedRounds(db,rpc,agents,{resolveDelay=3600,publicVector=false} = {}) {
  const clock = await seedLab(db,rpc,agents);
  const {now,opens,locks} = clock;
  const rounds = [];
  const repeat = publicVector ? "44444444-4444-4444-8444-444444444444" : randomUUID();
  for (const [profile,id] of [...Object.entries(markets),["BTC",repeat]]) {
    await addLabMarket(db,rpc,clock,id,profile,500,resolveDelay);
    const scenario = publicVector ? replaySeries(profile,id,opens,locks) : generateScenario({...example,market_id:id,profile,opens_at:iso(opens),
      starts_at:iso(opens-1800),locks_at:iso(locks),step_seconds:600},randomBytes(32));
    const first = snapshotAt(scenario,iso(now-1800));
    const second = snapshotAt(scenario,iso(now-30));
    assert.ok(first.observations.length < second.observations.length);
    rounds.push({id,first,second});
  }
  return {rounds,locks};
}

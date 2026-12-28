import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { computeSpecHash } from "@tlatoani/protocol-types";
import { signerAddress } from "@tlatoani/arena-client";
import { generateScenario, snapshotAt } from "@tlatoani/synthetic-scenarios";
import { example, markets } from "../../synthetic-scenarios/src/fixture.ts";
import { ocelote, quetzal } from "../../synthetic-scenarios/src/strategy-fixture.ts";

export const pair = revision => [ocelote,quetzal].map(a => ({...a,revision}));
export const iso = seconds => new Date(seconds*1000).toISOString().replace(".000Z","Z");

export async function laboratory(t) {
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

export async function seedRounds(db,rpc,agents) {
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
  const opens = now-3600, locks = now+10;
  rpc.time = now;
  await db.query(`INSERT INTO seasons(id,slug,name,starts_at,ends_at,rules,rules_hash)
    VALUES ($1,'lab','Sintética',$2,$3,'{}',sha256('{}'))`,[season,iso(opens),iso(locks+3600)]);
  const rounds = [];
  for (const [profile,id] of [...Object.entries(markets),["BTC",randomUUID()]]) {
    const spec = {source:"tlatoani_fixture",series_id:"lab_"+profile,observe_at:iso(locks),
      comparison:"gt",threshold:500,scale:0,void_after_hours:1};
    const hash = computeSpecHash(spec);
    const pda = await rpc.market(id,opens,locks,hash);
    await db.query(`INSERT INTO markets(id,season_id,question,category,opens_at,locks_at,observe_at,
      resolves_at,resolution_spec,spec_hash,status,onchain_pda)
      VALUES ($1,$2,'Prueba sintética de custodia','crypto',$3,$4,$4,$5,$6,decode($7,'hex'),'open',$8)`,
      [id,season,iso(opens),iso(locks),iso(locks+3600),spec,hash,pda]);
    const scenario = generateScenario({...example,market_id:id,profile,opens_at:iso(opens),
      starts_at:iso(opens-1800),locks_at:iso(locks),step_seconds:600},randomBytes(32));
    const first = snapshotAt(scenario,iso(now-1800));
    const second = snapshotAt(scenario,iso(now-30));
    assert.ok(first.observations.length < second.observations.length);
    rounds.push({id,first,second});
  }
  return {rounds,locks};
}

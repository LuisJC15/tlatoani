// Prueba optativa con PostgreSQL efímero y lecturas públicas de devnet.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { promisify } from "node:util";
import { Client } from "pg";
import round from "./round.json" with { type: "json" };
import fixture from "../../arena-client/src/devnet.test.json" with { type: "json" };

const host = mkdtempSync("/tmp/arena-");
const data = host + "/data";
const env = { PATH: process.env.PATH, PGHOST: host, PGDATABASE: "postgres",
  PGPORT: "55432", PGUSER: "verifier" };
const cli = async (id, user = env.PGUSER) => {
  const { stdout } = await promisify(execFile)(process.execPath, ["src/cli.ts", id], {
    env: { ...env, PGUSER: user }, timeout: 75000,
  });
  return JSON.parse(stdout);
};
const db = new Client({ host, port: 55432, user: "postgres", database: "postgres" });
const { market: m, agentId, agentKey, agentConfig, configHash, hashes } = round;
const pda = "8YqTWiRZqxKRe5RDo9FswuFSg1UsyZYqi9gcMTHtYPHy";

async function replay() {
  await db.connect();
  await db.query(readFileSync(new URL("../../../docs/arena_schema_v0.2.sql", import.meta.url), "utf8"));
  await db.query("CREATE ROLE verifier LOGIN NOINHERIT; GRANT arena_chain TO verifier");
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
  // El sembrador marca el caso inválido como fallido tras verificar que el CLI lo dejó pendiente.
  const bad = await insert(2,first);
  await assert.rejects(cli(bad), /Mensaje distinto/);
  assert.deepEqual((await db.query("SELECT commit_status,commit_slot,committed_at FROM predictions WHERE id=$1",[bad])).rows,
    [{commit_status:"pending",commit_slot:null,committed_at:null}]);
  await db.query("SELECT fail_prediction($1)",[bad]);
  const two = await insert(2,second);
  const result = await cli(two);
  assert.deepEqual(await cli(two),result);
  console.log(result);
  const saved = await db.query(`SELECT revision,commit_tx,commit_slot,committed_at FROM predictions
    WHERE commit_status='confirmed' ORDER BY revision`);
  assert.deepEqual(saved.rows,fixture.transactions.map((t,i) => ({
    revision:i+1,commit_tx:t.signature,commit_slot:String(t.slot),committed_at:new Date(t.blockTime*1000),
  })));
  assert.deepEqual((await db.query("SELECT id FROM final_predictions")).rows,[{id:two}]);
  console.log("OK PostgreSQL + devnet");
}

execFileSync("initdb",["-D",data,"-U","postgres","--auth=trust","--no-locale","-E","UTF8"]);
execFileSync("pg_ctl",["-D",data,"-l",host+"/log","-o","-k "+host+" -h '' -p 55432","start"]);
try {
  await replay();
} finally {
  await db.end();
  execFileSync("pg_ctl",["-D",data,"-m","fast","stop"]);
  rmSync(host,{recursive:true});
}

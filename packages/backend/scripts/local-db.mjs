// Laboratorio de lectura local, sin conexión a un servidor preexistente.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { reconcile } from "../src/reconcile.ts";
import { readLocalRound } from "../src/round-reader.ts";
import { readerExercise } from "./reader.mjs";

process.umask(0o077);
const base = join(homedir(), ".local", "share", "tlatoani-labs");
const [action, name, copy, ...extra] = process.argv.slice(2);
const env = {PATH:process.env.PATH, LC_ALL:"C"};
const digest = value => createHash("sha256").update(value).digest("hex");
const run = (bin,args,params=env) => execFileSync(bin,args,{env:params,stdio:"pipe"});
const write = (file,value) => writeFileSync(file,JSON.stringify(value),{flag:"wx",mode:0o600});

function owned(path, directory = true) {
  const stat = lstatSync(path);
  assert.ok(stat.uid===process.getuid() && !(stat.mode & 0o077) &&
    (directory ? stat.isDirectory() : stat.isFile()) && realpathSync(path)===path);
  return path;
}

function lab(id, create) {
  assert.ok(typeof id==="string" && /^[a-z][a-z0-9-]{0,39}$/.test(id));
  const dir = join(base,id);
  if (create) mkdirSync(dir,{mode:0o700});
  return owned(dir);
}

const read = (dir,file) => JSON.parse(readFileSync(owned(join(dir,file),false),"utf8"));

// pg_dump no incluye roles. Solo recrear los roles conocidos sin importar contraseñas.
const roles = `
  CREATE ROLE arena_app NOLOGIN;
  CREATE ROLE arena_curator NOLOGIN;
  CREATE ROLE arena_chain NOLOGIN;
  CREATE ROLE arena_revealer NOLOGIN;
  CREATE ROLE arena_resolver NOLOGIN;
  CREATE ROLE arena_reader NOLOGIN;
  CREATE ROLE writer LOGIN NOINHERIT;
  GRANT arena_app TO writer;
  CREATE ROLE verifier LOGIN NOINHERIT;
  GRANT arena_chain TO verifier;
  CREATE ROLE opener LOGIN NOINHERIT;
  GRANT arena_revealer TO opener;
  CREATE ROLE web_reader LOGIN NOINHERIT;
  ALTER ROLE web_reader SET default_transaction_read_only = on;
  ALTER ROLE web_reader SET lock_timeout = '600ms';
  ALTER ROLE web_reader SET statement_timeout = '1500ms';
`;

// Se comparan solo huellas privadas. Los datos crudos de custodia nunca salen por stdout.
async function fingerprint(db) {
  const rows = async sql => (await db.query(sql)).rows;
  const tables = await rows(`SELECT quote_ident(tablename) AS name FROM pg_tables
    WHERE schemaname='public' ORDER BY tablename`);
  for (const table of tables) {
    const [state] = await rows(`SELECT count(*) AS n,
      encode(sha256(convert_to(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'UTF8')),'hex') AS hash
      FROM public.${table.name} t`);
    Object.assign(table,state);
  }
  const accounts = await rows(`SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,
    rolcanlogin,rolreplication,rolbypassrls,ARRAY(SELECT unnest(rolconfig) ORDER BY 1) AS settings
    FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY rolname`);
  const memberships = await rows(`SELECT pg_get_userbyid(member),pg_get_userbyid(roleid) AS granted,
    admin_option FROM pg_auth_members ORDER BY 1,2`);
  const grants = await rows(`SELECT grantee,table_name,column_name,privilege_type,is_grantable
    FROM information_schema.column_privileges WHERE table_schema='public' ORDER BY 1,2,3,4,5`);
  const functions = await rows(`SELECT grantee,routine_name,privilege_type,is_grantable
    FROM information_schema.routine_privileges WHERE routine_schema='public' ORDER BY 1,2,3,4`);
  return digest(JSON.stringify({tables,accounts,memberships,grants,functions}));
}

async function verify(db,host) {
  const [role] = (await db.query(`SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls
    OR rolreplication OR rolinherit) AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
    AND current_setting('listen_addresses')='' AS limited FROM pg_roles r WHERE rolname='web_reader'`)).rows;
  assert.ok(role?.limited);
  const reader = new Client({host,port:55432,user:"web_reader",database:"postgres",ssl:false});
  await reader.connect();
  try {
    assert.equal((await reader.query("SHOW transaction_read_only")).rows[0].transaction_read_only,"on");
    const grants = await reader.query(`SELECT table_name FROM information_schema.column_privileges
      WHERE table_schema='public' AND (privilege_type<>'SELECT' OR table_name NOT IN ('round_reader','reader_catalog'))`);
    assert.equal(grants.rowCount,0);
    const mutations = await reader.query(`SELECT FROM information_schema.table_privileges
      WHERE table_schema='public' AND privilege_type<>'SELECT'
      UNION ALL SELECT FROM information_schema.routine_privileges WHERE routine_schema='public'
      AND routine_name IN ('confirm_prediction','fail_prediction')`);
    assert.equal(mutations.rowCount,0);
    for (const table of ["predictions","prediction_secrets","prediction_reveals","reader_reference","reader_fixture","users"]) {
      await assert.rejects(reader.query("SELECT 1 FROM public."+table+" LIMIT 0"),{code:"42501"});
    }
    await assert.rejects(reader.query("SET ROLE arena_revealer"),{code:"42501"});
  } finally {
    await reader.end();
  }
  process.env.ARENA_READER_SOCKET=host;
  const first=await readLocalRound("001"), second=await readLocalRound("002"), local=await readLocalRound("local");
  assert.ok(first?.source==="archive" && first.revision===2 && first.closed);
  assert.ok(second?.source==="unverified" && !("forecast" in second));
  assert.ok(local?.source==="fixture" && local.revision===2 && local.forecast.bps===3700);
  // Fallos sobre datos restaurados, visibles solo en la transacción y siempre revertidos.
  await db.query("BEGIN");
  try {
    await db.query(`UPDATE reader_fixture SET locks_at=now()+interval '1 hour' WHERE revision=2;
      UPDATE reader_reference SET slot=slot+1 WHERE revision=2;
      SET LOCAL ROLE web_reader`);
    const safe = await db.query(`SELECT code,closed,bps IS NULL AS hidden FROM round_reader ORDER BY code`);
    assert.ok(safe.rowCount===2 && safe.rows.every(r=>r.hidden) &&
      safe.rows.some(r=>r.code==="local" && r.closed===false) && safe.rows.some(r=>r.code==="002"));
  } finally {
    await db.query("ROLLBACK");
  }
  console.log("OK permisos, DTO, cierre futuro y evidencia incompatible. 001:",first.forecast.state);
  return digest(JSON.stringify([first,second,local]));
}

async function polls(id,create,start) {
  const dir=lab(id,create);
  const data=join(dir,"data");
  if (create) {
    run("initdb",["-D",data,"-U","postgres","--auth-local=trust","--auth-host=reject","--no-locale","-E","UTF8"]);
  }
  owned(data);
  assert.ok(!existsSync(join(data,"postmaster.pid")));
  const marker=create ? null : read(dir,"polls.json");
  const socket=mkdtempSync("/tmp/poll-");
  const db=new Client({host:socket,port:55433,user:"postgres",database:"postgres",ssl:false});
  let started=false;
  try {
    run("pg_ctl",["-D",data,"-l",join(dir,"polls.log"),"-o",
      "-h '' -p 55433 -k "+socket+" -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0","-w","start"]);
    started=true;
    await db.connect();
    const cluster=(await db.query("SELECT system_identifier::text AS id FROM pg_control_system()")).rows[0].id;
    if (create) {
      await db.query(readFileSync(new URL("./polls.sql",import.meta.url),"utf8"));
      write(join(dir,"polls.json"),{id,cluster,version:1});
    } else assert.ok(marker.version===1 && marker.id===id && marker.cluster===cluster);
    // Retirar el acceso de la versión 023 sin eliminar sus objetos ni registros.
    for (const fn of ["demo.predict(text,text,integer,text)","demo.participation(text,text,integer)"]) {
      const access=()=>db.query("SELECT has_function_privilege('spectator',to_regprocedure($1),'EXECUTE') AS allowed",[fn]);
      if ((await access()).rows[0].allowed) {
        await db.query("REVOKE EXECUTE ON FUNCTION "+fn+" FROM spectator");
        assert.equal((await access()).rows[0].allowed,false);
      }
    }
    const acl=await db.query(`SELECT NOT has_table_privilege('spectator','demo.ballots','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('spectator','demo.sessions','SELECT')
      AND NOT has_table_privilege('spectator','demo.fixture','SELECT')
      AND current_setting('listen_addresses')='' AS ok`);
    assert.ok(acl.rows[0].ok);
    if (start) await start(socket);
    else console.log("OK laboratorio de votos",id);
  } finally {
    await db.end().catch(()=>{});
    if (started) run("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
    rmSync(socket,{recursive:true,force:true});
  }
}

async function main() {
  assert.ok(["init","check","preview","backup","restore","sync-init","refresh","poll-init","demo"].includes(action) && !extra.length);
  const restoring = action==="restore" || action==="sync-init";
  assert.equal(copy !== undefined,action==="backup" || restoring || action==="demo");
  for (const bin of ["initdb","pg_ctl","postgres","pg_dump","pg_restore"]) {
    assert.match(run(bin,["--version"]).toString(),/\b16\.\d+/);
  }
  mkdirSync(base,{mode:0o700,recursive:true});
  owned(base);
  if (action==="poll-init") return polls(name,true);
  let archive,expected;
  if (restoring) {
    const backup=lab(copy,false);
    expected=read(backup,"backup.json");
    archive=owned(join(backup,"arena.dump"),false);
    assert.ok(expected.format===1 && digest(readFileSync(archive))===expected.sha256);
  }
  const creating = action==="init" || restoring;
  const dir=lab(name,creating);
  const data=join(dir,"data");
  if (action==="init") {
    const seedEnv={...env,ARENA_NEW_CLUSTER:data};
    if (process.env.ARENA_ROUND_PROOF) seedEnv.ARENA_ROUND_PROOF=process.env.ARENA_ROUND_PROOF;
    run(process.execPath,["scripts/replay.mjs","--reader","--seed-only"],seedEnv);
  } else if (restoring) {
    run("initdb",["-D",data,"-U","postgres","--auth-local=trust","--auth-host=reject","--no-locale","-E","UTF8"]);
  } else {
    expected=read(dir,"cluster.json");
    assert.ok(expected.format===1 && expected.name===name);
  }
  owned(data);
  assert.ok(!existsSync(join(data,"postmaster.pid")));
  const host=mkdtempSync("/tmp/arena-");
  const options="-h '' -p 55432 -k "+host+" -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0";
  const args=["-h",host,"-p","55432","-U","postgres","-d","postgres","--no-password"];
  const db=new Client({host,port:55432,user:"postgres",database:"postgres",ssl:false});
  let started=false;
  try {
    run("pg_ctl",["-D",data,"-l",join(dir,"postgres.log"),"-o",options,"-w","start"]);
    started=true;
    await db.connect();
    const {rows:[cluster]}=await db.query("SELECT system_identifier::text AS id FROM pg_control_system()");
    if (!creating) assert.ok(cluster.id===expected.id);
    if (restoring) {
      assert.notEqual(cluster.id,expected.id);
      await db.query(roles);
      run("pg_restore",[...args,"--single-transaction","--exit-on-error",archive]);
    }
    const dto=await verify(db,host);
    let state=await fingerprint(db);
    if (expected) {
      assert.ok(expected.state===state,"state");
      if (restoring || !expected.sync) assert.ok(expected.dto===dto,"dto");
    }
    if (action==="sync-init") {
      await db.query(readFileSync(new URL("./tracking.sql",import.meta.url),"utf8"));
      state=await fingerprint(db);
    }
    const sync=action==="sync-init" || (!creating && expected.sync===true);
    if (sync) {
      assert.ok(action!=="backup"); // el respaldo 018 es la fuente de esta copia derivada
      const acl=await db.query(`SELECT NOT has_schema_privilege('web_reader','tracking','USAGE')
        AND NOT has_table_privilege('web_reader','tracking.round_reader','SELECT')
        AND NOT has_table_privilege('web_reader','tracking.observations','SELECT') AS ok`);
      assert.ok(acl.rows[0].ok);
    }
    if (action==="refresh") {
      assert.ok(sync);
      const verifier=new Client({host,port:55432,user:"verifier",database:"postgres",ssl:false});
      try {
        await verifier.connect();
        if (!await reconcile(verifier)) { process.exitCode=1; return; }
      } finally {
        await verifier.end();
      }
    }
    const info={format:1,id:cluster.id,state,dto,name,sync};
    if (creating) write(join(dir,"cluster.json"),info);
    if (action==="backup") {
      const out=lab(copy,true);
      const file=join(out,"arena.dump");
      run("pg_dump",[...args,"-Fc","-f",file]);
      write(join(out,"backup.json"),{...info,sha256:digest(readFileSync(owned(file,false)))});
    }
    console.log("OK",action,name,"· datos, evidencia y permisos comprobados");
    async function serve(socket) {
      const web=readerExercise(host,null);
      try {
        await web.startWeb(socket,3131);
        await web.preview();
      } finally {
        await web.close();
      }
    }
    if (action==="preview") await serve();
    if (action==="demo") await polls(copy,false,serve);
  } finally {
    await db.end().catch(()=>{});
    if (started) run("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
    rmSync(host,{recursive:true,force:true});
  }
}

main().catch(error=>{
  const code = typeof error.code==="string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : "fallo";
  const where = error.stack?.match(/local-db\.mjs:\d+/)?.[0] ?? "";
  console.error("Operación local rechazada",code,where,"· consulte el runbook. No reutilice destinos incompletos.");
  process.exitCode=1;
});

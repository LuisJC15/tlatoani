// Solo para el clúster privado creado por replay.mjs. Nunca usa el PGHOST del llamador.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { Client } from "pg";

export function recoveryExercise(env, market, agent) {
  const host = env.PGHOST;
  const latest = (action, user) => promisify(execFile)(process.execPath,
    ["src/cli.ts",action,"--latest",market,agent], {
      env: {...env,PGUSER:user,...(action === "reveal" ? {ARENA_KEY_DIR:host} : {})},
      timeout:75000,
    });
  const verify = () => latest("verify","verifier").then(r => JSON.parse(r.stdout));
  const reveal = () => latest("reveal","opener").then(r => JSON.parse(r.stdout));

  async function restart(db) {
    const { rows: [old] } = await db.query("SELECT pg_postmaster_start_time()::text AS started");
    await db.end();
    execFileSync("pg_ctl",["-D",host+"/data","-m","fast","-l",host+"/log","restart"]);
    const fresh = new Client({host,port:Number(env.PGPORT),user:"postgres",database:"postgres"});
    await fresh.connect();
    const { rows: [now] } = await fresh.query("SELECT pg_postmaster_start_time()::text AS started");
    assert.notEqual(old.started,now.started);
    return fresh;
  }

  async function interrupt(db) {
    // AFTER UPDATE ocurre dentro de confirm_prediction, antes del COMMIT del CLI.
    await db.query(`CREATE FUNCTION replay.pause_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(910010); RETURN NEW; END $$;
      CREATE TRIGGER pause_confirmation AFTER UPDATE ON predictions
        FOR EACH ROW WHEN (NEW.commit_status='confirmed') EXECUTE FUNCTION replay.pause_confirmation();
      SELECT pg_advisory_lock(910010)`);
    const worker = latest("verify","verifier");
    const outcome = worker.then(() => "unexpected-success",error => error.signal ?? "worker-error");
    const until = Date.now()+45000;
    try {
      for (;;) {
        const lock = await db.query(`SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING(pid)
          WHERE l.locktype='advisory' AND l.objid=910010 AND NOT l.granted AND a.usename='verifier'`);
        if (lock.rowCount === 1) break;
        if (worker.child.exitCode !== null || Date.now()>until) throw new Error("No se alcanzó el punto de interrupción");
        await delay(100);
      }
      assert.ok(worker.child.kill("SIGKILL"));
      assert.equal(await outcome,"SIGKILL");
    } finally {
      if (worker.child.exitCode === null && !worker.child.killed) worker.child.kill();
      await db.query("SELECT pg_advisory_unlock(910010)");
    }
    // La desconexión revierte la transacción. DDL espera la liberación de sus bloqueos.
    await db.query("DROP TRIGGER pause_confirmation ON predictions; DROP FUNCTION replay.pause_confirmation()");
    return restart(db);
  }
  return {verify,reveal,restart,interrupt};
}

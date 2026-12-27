// Exclusivo del clúster efímero creado por replay.mjs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import round from "./round.json" with { type: "json" };
import fixture from "../../arena-client/src/devnet.test.json" with { type: "json" };

const ddl = readFileSync(new URL("./reader.sql", import.meta.url), "utf8");
const base = "http://127.0.0.1:3131";
const unavailable = "Lectura no disponible";
const hidden = "Pronóstico oculto";
const revealed = "Pronóstico final";

export function readerExercise(host, proof) {
  assert.match(host, /^\/tmp\/arena-[a-zA-Z0-9]{6}$/);
  let web;
  let ready = false;
  const privateValues = proof ? [proof.first, proof.second].flatMap(({salt,payload}) =>
    [salt, Buffer.from(salt,"hex").toString("base64"),payload.rationale].filter(Boolean)) : [];

  function inspect(text) {
    assert.ok(!privateValues.some(value => text.includes(value)), "Dato privado en respuesta");
    assert.ok(!/payload_canonical|prediction_secrets|ARENA_READER_SOCKET|BEGIN PRIVATE KEY|p_yes_bps/.test(text));
    assert.ok(!text.includes(host));
  }
  async function check(label) {
    for (const path of ["/lectura","/lectura?vista=despues&verified=true&revision=1&now=9999999999"]) {
      for (const headers of [{},{RSC:"1"}]) {
        const res = await fetch(base+path,{headers, signal: AbortSignal.timeout(8000)});
        assert.equal(res.status,200);
        assert.match(res.headers.get("cache-control") ?? "", /no-store/);
        if (headers.RSC) assert.match(res.headers.get("content-type"),/text\/x-component/);
        const body = await res.text();
        inspect(body);
        assert.ok(body.includes(label), "Se esperaba " + label);
        assert.equal(body.includes("Probabilidad de"),label===revealed);
        assert.equal(body.includes("class=\"meter\""),!headers.RSC && label===revealed);
        if (proof) {
          for (const item of [proof.first,proof.second]) {
            const percent = item.payload.p_yes_bps/100 + "%";
            assert.equal(body.includes(percent),item===proof.second && label===revealed);
          }
        }
        if (!headers.RSC && path==="/lectura") {
          for (const [,src] of body.matchAll(/<script[^>]+src="(\/_next\/static\/[^"]+)"/g)) {
            const script = await fetch(base+src);
            assert.equal(script.status,200);
            inspect(await script.text());
          }
        }
      }
    }
    console.log("OK HTML, RSC, scripts y no-store · "+label);
  }

  async function start(db,pda) {
    const {market:m,agentId,agentKey,configHash,hashes} = round;
    const tx = fixture.transactions.at(-1);
    await db.query(ddl);
    await db.query(`INSERT INTO reader_reference VALUES
      (true,$1,$2,$3,$4,decode($5,'hex'),decode($6,'hex'),$7,$8,$9,$10,decode($11,'hex'),$12,$13,$14)`,
      [m.id,agentId,agentKey,pda,m.spec_hash,configHash,m.question,m.opens_at,m.locks_at,
        hashes.length,hashes.at(-1),tx.signature,tx.slot,new Date(tx.blockTime*1000)]);
    for (const table of ["predictions","prediction_secrets","prediction_reveals","users","reader_reference"]) {
      const {rows:[row]} = await db.query("SELECT has_table_privilege('web_reader',$1,'SELECT') AS allowed",[table]);
      assert.equal(row.allowed,false);
    }
    web = spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3131"],{
      cwd:new URL("../../web/",import.meta.url), stdio:"inherit",
      env:{PATH:process.env.PATH,NEXT_TELEMETRY_DISABLED:"1",ARENA_READER_SOCKET:host},
    });
    for (let i=0;i<80;i++) {
      assert.equal(web.exitCode,null,"No arrancó Next");
      if (await fetch(base).then(r=>r.ok,()=>false)) break;
      await delay(100);
    }
    await check(unavailable);
    ready = true;
  }

  async function verified(db) {
    await check(revealed);
    // Reloj anterior al cierre en una copia transaccional de la consulta.
    // El piloto nunca sustituye el reloj de la ruta.
    await db.query("BEGIN");
    try {
      const view = ddl.slice(ddl.indexOf("CREATE VIEW"),ddl.indexOf("GRANT SELECT"));
      await db.query(view.replace("CREATE VIEW public.round_reader","CREATE TEMP VIEW early_reader")
        .replaceAll("statement_timestamp()", "(m.locks_at - interval '1 second')"));
      const {rows} = await db.query("SELECT closed,bps FROM early_reader");
      assert.deepEqual(rows,[{closed:false,bps:null}]);
      // La copia temporal altera solo la sal. La tabla real y sus triggers siguen intactos.
      await db.query(`CREATE TEMP VIEW bad_reveal AS SELECT prediction_id, payload,
        payload_canonical, revealed_at, p_yes_bps, sha256(salt) AS salt FROM public.prediction_reveals`);
      await db.query(view.replace("CREATE VIEW public.round_reader","CREATE TEMP VIEW bad_reader")
        .replace("JOIN prediction_reveals r","JOIN bad_reveal r"));
      const invalid = await db.query("SELECT closed,bps FROM bad_reader");
      assert.deepEqual(invalid.rows,[{closed:true,bps:null}]);
      await db.query("SET LOCAL search_path = replay, pg_catalog, public");
      await db.query(`INSERT INTO predictions(agent_id,agent_version_id,market_id,revision,commitment)
        SELECT agent_id,agent_version_id,market_id,revision+1,commitment FROM final_predictions`);
      assert.equal((await db.query("SELECT 1 FROM public.round_reader")).rowCount,0);
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("UPDATE reader_reference SET slot=slot+1");
    await check(unavailable);
    await db.query("UPDATE reader_reference SET slot=slot-1");
    await check(revealed);
    console.log("OK reloj anticipado, apertura alterada, revisión pendiente y slot incompatible");
  }

  async function close() {
    if (!web || web.exitCode !== null || web.signalCode !== null) return;
    const done = once(web,"exit");
    web.kill("SIGTERM");
    await done;
  }
  async function preview() {
    console.log("Vista local "+base+"/lectura · Ctrl+C para finalizar");
    await Promise.race([once(process,"SIGINT"),once(process,"SIGTERM"),once(web,"exit")]);
  }
  return { start, verified, close, preview, hidden:()=>check(hidden), missing:()=>check(unavailable), offline:()=>ready && check(unavailable) };
}

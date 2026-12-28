// Exclusivo del clúster efímero creado por replay.mjs.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import round from "./round.json" with { type: "json" };
import { randomBytes, randomUUID } from "node:crypto";
import { canonicalJson, computeCommitment } from "@tlatoani/protocol-types";

const ddl = readFileSync(new URL("./reader.sql", import.meta.url), "utf8");
const unavailable = "Lectura no disponible";
const hidden = "Pronóstico oculto";
const revealed = "Pronóstico final";

export function readerExercise(host, proof, seedOnly = false) {
  assert.match(host, /^\/tmp\/arena-[a-zA-Z0-9]{6}$/);
  let web, base;
  let ready = false;
  const privateValues = proof ? [proof.first, proof.second].flatMap(({salt,payload}) =>
    [salt, Buffer.from(salt,"hex").toString("base64"),payload.rationale].filter(Boolean)) : [];

  function inspect(text) {
    assert.ok(!privateValues.some(value => text.includes(value)), "Dato privado en respuesta");
    assert.ok(!/payload_canonical|prediction_secrets|ARENA_READER_SOCKET|BEGIN PRIVATE KEY|p_yes_bps/.test(text));
    assert.ok(!text.includes(host));
  }
  async function check(label, route, local = false) {
    if (seedOnly) return;
    for (const path of route ? [route] : ["/lectura","/lectura?ronda=001&vista=despues&verified=true&revision=1&now=9999999999"]) {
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
        assert.equal(body.includes("37%"),local && label===revealed);
        assert.ok(!body.includes("29%"));
        if (local || label==="No revelada" || label===unavailable) {
          assert.ok(!body.includes(round.hashes[1]) && !body.includes("Firma de la revisión"));
        }
        if (proof) {
          for (const item of [proof.first,proof.second]) {
            const percent = item.payload.p_yes_bps/100 + "%";
            assert.equal(body.includes(percent),!local && item===proof.second && label===revealed);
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
    console.log("OK HTML/RSC no-store",route ?? "001",label);
  }

  const localPath = "/lectura?ronda=local";
  const secondPath = "/lectura?ronda=002";
  async function start(db) {
    await db.query(ddl);
    const market = randomUUID();
    await db.query(`INSERT INTO reader_rounds VALUES
      ('002','f1137c8d-d726-4344-94a8-b03b6cf7ad85',NULL,'unverified'),
      ('local',$1,$2,'fixture')`,[market,round.agentId]);
    // Dos aperturas locales, sin fabricar transacciones ni firmas de Solana.
    for (const revision of [1,2]) {
      const salt = randomBytes(32);
      const payload = {v:1,market_id:market,agent_id:round.agentId,agent_version:1,
        config_hash:round.configHash,revision,p_yes_bps:revision===1?2900:3700,
        rationale:"test-only-"+randomUUID()};
      privateValues.push(salt.toString("hex"),salt.toString("base64"),payload.rationale);
      await db.query(`INSERT INTO reader_fixture VALUES ($1,$2,$3,'¿Superará 20 el índice de prueba?',
        now()-interval '1 hour',now(),decode($4,'hex'),$5,$6)`,[market,round.agentId,revision,
        computeCommitment(payload,salt.toString("hex")),canonicalJson(payload),salt]);
      salt.fill(0);
    }
    for (const table of ["predictions","prediction_secrets","prediction_reveals","users",
      "reader_reference","reader_fixture","reader_rounds","final_predictions"]) {
      const {rows:[row]} = await db.query("SELECT has_table_privilege('web_reader',$1,'SELECT') AS allowed",[table]);
      assert.equal(row.allowed,false);
    }
    if (seedOnly) return;
    await startWeb(undefined,process.argv.includes("--preview") ? 3131 : 0);
    await check(unavailable);
    ready = true;
  }

  async function startWeb(pollSocket, port=0) {
    web = fork("node_modules/next/dist/bin/next",["start","-H","127.0.0.1","-p",String(port)],{
      cwd:new URL("../../web/",import.meta.url),
      execArgv:["--import",new URL("./next-listen.mjs",import.meta.url).href],
      env:{PATH:process.env.PATH,NEXT_TELEMETRY_DISABLED:"1",ARENA_READER_SOCKET:host,ARENA_POLL_SOCKET:pollSocket},
    });
    // Esperar al hijo que abrió el puerto antes de hacer cualquier solicitud.
    const stopped = new AbortController();
    web.once("exit",()=>stopped.abort());
    const signal = AbortSignal.any([stopped.signal,AbortSignal.timeout(15000)]);
    const [{arenaPort}] = await once(web,"message",{signal}).catch(error=>{
      if (stopped.signal.aborted) throw new Error("Next no obtuvo el puerto",{cause:error});
      throw error;
    });
    assert.ok(Number.isInteger(arenaPort) && arenaPort>0 && (port===0 || arenaPort===port));
    base = "http://127.0.0.1:"+arenaPort;
    const response = await fetch(base,{signal,redirect:"error"});
    await response.body?.cancel();
    assert.ok(response.ok,"No arrancó Next");
    if (pollSocket) console.log("Demo interactiva "+base+"/arena");
    return base;
  }

  async function register(db) {
    // Publicar solo después de conciliar todo el archivo. El catálogo no acredita confirmaciones.
    const {rows} = await db.query(`SELECT revision FROM reader_reference
      WHERE market_id=$1 AND agent_id=$2 ORDER BY revision`,[round.market.id,round.agentId]);
    assert.deepEqual(rows,[{revision:1},{revision:2}]);
    await db.query("INSERT INTO reader_rounds VALUES ('001',$1,$2,'archive')",
      [round.market.id,round.agentId]);
    await check(hidden);
  }

  async function verified(db) {
    await check(revealed);
    // Reloj anterior al cierre en una copia transaccional de la consulta.
    // El piloto nunca sustituye el reloj de la ruta.
    await db.query("BEGIN");
    try {
      const view = ddl.slice(ddl.indexOf("CREATE VIEW public.round_reader"),ddl.indexOf("GRANT SELECT ON public.round_reader"));
      await db.query("SELECT set_config('replay.close',$1,true)", [round.market.locks_at]);
      await db.query(view.replace("CREATE VIEW public.round_reader","CREATE TEMP VIEW early_reader")
        .replaceAll("statement_timestamp()", "(current_setting('replay.close')::timestamptz - interval '1 second')"));
      const {rows} = await db.query("SELECT closed,bps FROM early_reader WHERE code='001'");
      assert.deepEqual(rows,[{closed:false,bps:null}]);
      // La copia temporal altera solo la sal. La tabla real y sus triggers siguen intactos.
      await db.query(`CREATE TEMP VIEW bad_reveal AS SELECT prediction_id, payload,
        payload_canonical, revealed_at, p_yes_bps, sha256(salt) AS salt FROM public.prediction_reveals`);
      await db.query(view.replace("CREATE VIEW public.round_reader","CREATE TEMP VIEW bad_reader")
        .replace("JOIN prediction_reveals r","JOIN bad_reveal r"));
      const invalid = await db.query("SELECT closed,bps FROM bad_reader WHERE code='001'");
      assert.deepEqual(invalid.rows,[{closed:true,bps:null}]);
      await db.query("SET LOCAL search_path = replay, pg_catalog, public");
      await db.query(`INSERT INTO predictions(agent_id,agent_version_id,market_id,revision,commitment)
        SELECT agent_id,agent_version_id,market_id,revision+1,commitment FROM final_predictions`);
      assert.equal((await db.query("SELECT 1 FROM public.round_reader WHERE code='001'")).rowCount,0);
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("UPDATE reader_reference SET slot=slot+1 WHERE market_id=$1 AND revision=2",[round.market.id]);
    await check(unavailable);
    await check(revealed,localPath,true);
    await db.query("UPDATE reader_reference SET slot=slot-1 WHERE market_id=$1 AND revision=2",[round.market.id]);
    await check(revealed);
    console.log("OK reloj anticipado, apertura alterada, revisión pendiente y slot incompatible");
  }

  async function restart(db, restartCluster) {
    const snapshot = async client => (await client.query(`SELECT code,source,revision,slot,commitment,bps
      FROM public.round_reader ORDER BY code`)).rows;
    const before = await snapshot(db);
    const fresh = await restartCluster(db);
    assert.ok(JSON.stringify(before) === JSON.stringify(await snapshot(fresh)), "Cambió el catálogo al reiniciar");
    console.log("OK reinicio físico y misma proyección pública sin reimportar");
    return fresh;
  }

  async function persisted(db) {
    await Promise.all([check(proof ? revealed : hidden),check("No revelada",secondPath),
      check(revealed,localPath,true)]);
    for (const id of ["","999","001%27","001&ronda=002","..%2F001"]) {
      await check(unavailable,"/lectura?ronda="+id);
    }
    // El hash de otra ronda sería válido en origen. No debe abrirse en el mercado local.
    await db.query("BEGIN");
    try {
      if (proof) {
        const swapped = await db.query(`UPDATE reader_fixture t SET commitment=p.commitment,
          salt=r.salt,payload_canonical=r.payload_canonical
          FROM predictions p JOIN prediction_reveals r ON r.prediction_id=p.id
          WHERE p.market_id=$1 AND p.agent_id=t.agent_id AND p.revision=t.revision`,[round.market.id]);
        assert.equal(swapped.rowCount,1);
        const {rows} = await db.query("SELECT bps IS NULL AS hidden FROM round_reader WHERE code='local'");
        assert.deepEqual(rows,[{hidden:true}]);
      }
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("UPDATE reader_fixture SET locks_at=now()+interval '1 hour' WHERE revision=2");
    await check(hidden,localPath+"&vista=despues&verified=true",true);
    await check(proof ? revealed : hidden);
    await db.query("UPDATE reader_fixture SET locks_at=now()-interval '1 hour' WHERE revision=2");
    await db.query("BEGIN");
    try {
      await db.query("LOCK TABLE reader_rounds IN ACCESS EXCLUSIVE MODE");
      await check(unavailable,"/lectura?ronda=001");
    } finally {
      await db.query("ROLLBACK");
    }
    await check(revealed,localPath,true);
    await check(proof ? revealed : hidden);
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
  return { start, startWeb, register, verified, restart, persisted, close, preview, missing:()=>check(unavailable),
    offline:async () => {
      if (!ready) return;
      await check(unavailable);
      await check(unavailable,localPath,true);
    },
  };
}

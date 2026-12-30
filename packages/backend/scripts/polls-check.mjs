import test from "node:test";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { buffer } from "node:stream/consumers";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, mkdtempSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { readSeason } from "../src/season-reader.ts";
import { readerExercise } from "./reader.mjs";

// El transporte usa el puerto del hijo. Host y Origin conservan el contrato de la demo.
async function postTo(base,name,headers) {
  assert.notEqual(new URL(base).port,"3131","Nunca enviar votos a la vista previa");
  const req=request(base+"/arena/"+name,{method:"POST",
    headers:{host:"127.0.0.1:3131",origin:"http://127.0.0.1:3131","x-arena":"demo",...headers},
    signal:AbortSignal.timeout(6000)});
  const response=once(req,"response");
  req.end();
  const [res]=await response;
  return new Response(await buffer(res),{status:res.statusCode,headers:res.headers});
}

test("puerto ocupado · rechaza el HTTP 200 ajeno antes de cualquier POST",async()=>{
  const methods=[];
  const decoy=createServer((req,res)=>{methods.push(req.method);res.end("OK")});
  decoy.listen(0,"127.0.0.1");
  await once(decoy,"listening");
  const web=readerExercise("/tmp/arena-000000",null);
  try {
    const port=decoy.address().port;
    assert.notEqual(port,3131);
    await assert.rejects(async()=>{
      const base=await web.startWeb(undefined,port);
      await postTo(base,"sesion",{});
    },/Next no obtuvo el puerto/);
  } finally {
    await web.close();
    await new Promise(resolve=>decoy.close(resolve));
    assert.deepEqual(methods,[]);
  }
});

test("demo HTTP y PostgreSQL aislados · voto, privacidad, reinicio y cierre",async()=>{
  const home=mkdtempSync("/tmp/arena-");
  const host=mkdtempSync("/tmp/poll-");
  const env={HOME:realpathSync(home),PATH:process.env.PATH,LC_ALL:"C"};
  const run=(bin,...args)=>execFileSync(bin,args,{env,stdio:"pipe"});
  const data=home+"/.local/share/tlatoani-labs/polls/data";
  let running=false;
  const start=()=>{
    run("pg_ctl","-D",data,"-o","-h '' -k "+host+" -p 55433","-l",home+"/pg.log","-w","start");
    running=true;
  };
  const stop=()=>{run("pg_ctl","-D",data,"-m","fast","-w","stop");running=false};
  const web=readerExercise(home,null);
  let base;
  let cookie="";
  const post=(name,extra={},suffix="")=>postTo(base,name+suffix,{cookie,...extra});
  const page=async(path,rsc=false)=>{
    const res=await fetch(base+"/arena"+path,{headers:{cookie,...(rsc?{RSC:"1"}:{})}});
    assert.match(res.headers.get("cache-control"),/no-store/);
    const text=await res.text();
    assert.doesNotMatch(text,/ARENA_POLL_SOCKET|demo\.ballots|arena_demo=|\/tmp\/poll-/);
    if (cookie) assert.ok(!text.includes(cookie.split("=")[1]));
    return text;
  };
  const sql=async sql=>{
    const db=new Client({host,port:55433,user:"postgres",database:"postgres",ssl:false});
    await db.connect();
    try {return (await db.query(sql)).rows} finally {await db.end()}
  };
  try {
    run(process.execPath,"scripts/local-db.mjs","poll-init","polls");
    start();
    base=await web.startWeb(host);
    const [{seconds}]=await sql("SELECT mod(extract(epoch FROM now()),180)::float AS seconds");
    if (seconds>155) await delay((181-seconds)*1000);
    const [{id}]=await sql("SELECT floor(extract(epoch FROM now())/180)::int AS id");
    const headers={"x-market":"BTC","x-round":String(id),"x-agent":"ocelote"};
    const vote=(extra={})=>post("voto",{...headers,...extra});
    assert.equal((await post("sesion",{origin:"https://invalid.example"})).status,403);
    assert.equal((await vote()).status,401);
    const init=await post("sesion");
    assert.equal(init.status,200);
    const set=init.headers.get("set-cookie");
    assert.ok(/HttpOnly/i.test(set) && /SameSite=strict/i.test(set) && /Path=\/arena/i.test(set));
    cookie=set.split(";")[0];
    assert.equal((await post("sesion")).headers.get("set-cookie"),null);
    for(const extra of [{origin:"null"},{origin:"http://localhost:9999"},{"x-arena":""},{"sec-fetch-site":"cross-site"}])
      assert.equal((await vote(extra)).status,403);
    for(const extra of [{"x-agent":"otro"},{"x-round":"1.2"},{"x-market":"BTC'"}])
      assert.equal((await vote(extra)).status,400);
    assert.equal((await post("voto",headers,"?ronda=1")).status,400);
    assert.equal((await vote({cookie:"arena_demo="+"a".repeat(64)})).status,401);
    assert.equal((await post("pronostico",{"x-market":"BTC","x-round":String(id),"x-direction":"up"})).status,404);
    assert.equal((await vote({"x-direction":"up"})).status,400);
    const path="?mercado=BTC&ronda="+id;
    for (const rsc of [false,true]){
      for (const mercado of ["BTC","ETH","SOL"]) {
        const report=readSeason({mercado});
        const body=await page("?mercado="+mercado+"&ronda="+id,rsc);
        // Flight entrega los datos al componente de voto. El HTML contiene las etiquetas.
        if (rsc) {
          assert.match(body,/"history":\{"resolved":180/);
          assert.match(body,/"covered":180/);
        } else {
          assert.match(body,/Temporada sintética/);
          assert.match(body,/Brier medio/);
          assert.match(body,/Cobertura/);
          assert.ok(body.includes("/temporada/"+mercado.toLowerCase()));
        }
        for (const agent of ["ocelote","quetzal"]) assert.ok(body.includes(Number(report.stats[agent].mean).toFixed(4)));
        assert.ok(!body.includes(report.season.digest));
        assert.doesNotMatch(body,/snapshot_hash|forecast|counts|Pronóstico simulado|votos registrados/);
      }
      const text=await page(path,rsc);
      assert.match(text,rsc ? /"voted":false/ : /Votación abierta/);
      assert.doesNotMatch(text,/forecast|counts|Pronóstico simulado|votos registrados|Tu pronóstico|submitted|not_up/);
    }
    assert.match(await page(path+"&ronda=1"),/Ronda no disponible/);
    assert.match(await page("?mercado=EUR"),/Ronda no disponible/);
    assert.match(await page("?ronda="+(id+1)),/Ronda no disponible/);
    const replies=await Promise.all([vote(),vote(),vote(),vote()]);
    const statuses=await Promise.all(replies.map(async res=>(await res.json()).result));
    assert.deepEqual(statuses.sort(),["existing","existing","existing","saved"]);
    assert.equal((await vote({"x-agent":"quetzal"})).status,409);
    assert.equal((await vote({"x-market":"ETH","x-agent":"quetzal"})).status,200);
    for (const shift of [-1,1]) assert.equal((await vote({"x-round":String(id+shift)})).status,409);
    assert.deepEqual(await sql("SELECT count(*)::int AS n FROM demo.ballots"),[{n:2}]);
    assert.match(await page(path),/Tu voto está registrado/);
    for (const rsc of [false,true]){
      const voted=await page(path,rsc);
      assert.match(voted,rsc ? /"voted":true/ : /Apoyo registrado · Pronósticos disponibles en/);
      if (rsc) assert.match(voted,/"history":null/);
      assert.doesNotMatch(voted,/forecast|counts|Pronóstico simulado|votos registrados|Brier medio/);
    }
    assert.doesNotMatch(await page("?mercado=SOL"),/Tu voto está registrado/);
    const race=await Promise.all(["ocelote","quetzal"].map(agent=>vote({"x-market":"SOL","x-agent":agent})));
    assert.deepEqual(race.map(res=>res.status).sort(),[200,409]);
    const original=cookie;
    cookie="";
    assert.doesNotMatch(await page(path),/Tu voto está registrado/);
    cookie=original;
    stop();
    assert.equal((await vote()).status,503);
    assert.match(await page(path),/Ronda no disponible/);
    start();
    assert.match(await page(path),/Tu voto está registrado/);
    const attempts=[];
    for(let i=0;i<26;i++) {
      const res=await vote();
      attempts.push(res);
      if (res.status===429) break;
    }
    assert.ok(attempts.some(res=>res.status===429));
    assert.ok(attempts.every(res=>[200,429].includes(res.status)));
    // Solo sobre la base temporal: trasladar los votos a la ventana cerrada anterior.
    await sql("UPDATE demo.ballots SET round_id=round_id-1 WHERE market<>'SOL'");
    const past=await page("?mercado=BTC&ronda="+(id-1));
    assert.match(past,/Popularidad del público/);
    assert.match(past,/Pronóstico simulado/);
    assert.match(past,/1 voto registrado/);
    assert.doesNotMatch(past,/Elegir a/);
    assert.match(await page("?mercado=SOL&ronda="+(id-1)),/Sin votos en esta ronda/);
    await sql("TRUNCATE demo.limits; UPDATE demo.sessions SET expires=now()-interval '1 second'");
    assert.equal((await vote()).status,401);
  } finally {
    await web.close();
    if (running) stop();
    rmSync(host,{recursive:true,force:true});
    rmSync(home,{recursive:true,force:true});
  }
});

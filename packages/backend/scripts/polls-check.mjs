import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync, mkdtempSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { readerExercise } from "./reader.mjs";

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
  const origin="http://127.0.0.1:3131";
  let cookie="";
  const post=(name,extra={},suffix="")=>fetch(origin+"/arena/"+name+suffix,{method:"POST",
    headers:{origin,"x-arena":"demo",cookie,...extra}});
  const page=async(path,rsc=false)=>{
    const res=await fetch(origin+"/arena"+path,{headers:{cookie,...(rsc?{RSC:"1"}:{})}});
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
    await web.startWeb(host);
    const [{seconds}]=await sql("SELECT mod(extract(epoch FROM now()),180)::float AS seconds");
    if (seconds>155) await delay((181-seconds)*1000);
    const [{id}]=await sql("SELECT floor(extract(epoch FROM now())/180)::int AS id");
    const headers={"x-market":"BTC","x-round":String(id),"x-agent":"ocelote"};
    const pick=(extra={})=>post("pronostico",{"x-market":"BTC","x-round":String(id),"x-direction":"not_up",...extra});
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
    const path="?mercado=BTC&ronda="+id;
    for (const rsc of [false,true]){
      const text=await page(path,rsc);
      assert.match(text,/Votación abierta/);
      assert.doesNotMatch(text,/forecast|counts|Pronóstico simulado|votos registrados/);
    }
    assert.match(await page(path+"&ronda=1"),/Ronda no disponible/);
    assert.match(await page("?mercado=EUR"),/Ronda no disponible/);
    assert.match(await page("?ronda="+(id+1)),/Ronda no disponible/);
    assert.equal((await pick({origin:"https://invalid.example"})).status,403);
    assert.equal((await pick({cookie:""})).status,401);
    for (const bad of [{"x-agent":"ocelote"},{"x-market":"EUR"},{"x-direction":"down"},{"x-round":"01"}])
      assert.equal((await pick(bad)).status,400);
    assert.equal((await vote({"x-direction":"up"})).status,400);
    for (const shift of [-1,1]) assert.equal((await pick({"x-round":String(id+shift)})).status,409);
    const picks=await Promise.all([pick(),pick(),pick()]);
    assert.deepEqual((await Promise.all(picks.map(async res=>(await res.json()).result))).sort(),["existing","existing","saved"]);
    assert.equal((await pick({"x-direction":"up"})).status,409);
    for(const rsc of [false,true]){
      const text=await page(path,rsc);
      assert.doesNotMatch(text,/forecast|counts|direction|not_up|Tu voto está registrado|Elegiste/);
    }
    assert.match(await page(path),/Pronóstico registrado/);
    assert.doesNotMatch(await page("?mercado=ETH"),/Pronóstico registrado/);
    const replies=await Promise.all([vote(),vote(),vote(),vote()]);
    const statuses=await Promise.all(replies.map(async res=>(await res.json()).result));
    assert.deepEqual(statuses.sort(),["existing","existing","existing","saved"]);
    assert.equal((await vote({"x-agent":"quetzal"})).status,409);
    assert.equal((await vote({"x-market":"ETH","x-agent":"quetzal"})).status,200);
    for (const shift of [-1,1]) assert.equal((await vote({"x-round":String(id+shift)})).status,409);
    assert.deepEqual(await sql("SELECT count(*)::int AS n FROM demo.ballots"),[{n:2}]);
    assert.match(await page(path),/Tu voto está registrado/);
    assert.doesNotMatch(await page("?mercado=SOL"),/Tu voto está registrado/);
    const race=await Promise.all(["ocelote","quetzal"].map(agent=>vote({"x-market":"SOL","x-agent":agent})));
    assert.deepEqual(race.map(res=>res.status).sort(),[200,409]);
    const pickRace=await Promise.all(["up","not_up"].map(d=>pick({"x-market":"SOL","x-direction":d})));
    assert.deepEqual(pickRace.map(res=>res.status).sort(),[200,409]);
    assert.deepEqual(await sql("SELECT count(*)::int AS n FROM demo.picks"),[{n:2}]);
    assert.doesNotMatch(await page("?mercado=ETH"),/Pronóstico registrado/);
    const original=cookie;
    cookie="";
    assert.doesNotMatch(await page(path),/Tu voto está registrado/);
    assert.doesNotMatch(await page(path),/Pronóstico registrado/);
    cookie=original;
    stop();
    assert.equal((await vote()).status,503);
    assert.equal((await pick()).status,503);
    assert.match(await page(path),/Ronda no disponible/);
    start();
    assert.match(await page(path),/Tu voto está registrado/);
    assert.match(await page(path),/Pronóstico registrado/);
    let code=0;
    for(let i=0;i<26 && code!==429;i++) code=(await pick()).status;
    assert.equal(code,429);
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
    await sql("UPDATE demo.picks SET round_id=round_id-1");
    const past=await page("?mercado=BTC&ronda="+(id-1));
    assert.match(past.replaceAll("<!-- -->",""),/Elegiste «No sube»/);
    cookie="";
    assert.doesNotMatch(await page("?mercado=BTC&ronda="+(id-1)),/Elegiste|not_up/);
    cookie=original;
    assert.match(past,/Popularidad del público/);
    assert.match(past,/Pronóstico simulado/);
    assert.match(past,/1 voto registrado/);
    assert.doesNotMatch(past,/Elegir a/);
    assert.match(await page("?mercado=SOL&ronda="+(id-1)),/Sin votos en esta ronda/);
    await sql("TRUNCATE demo.limits; UPDATE demo.sessions SET expires=now()-interval '1 second'");
    assert.equal((await vote()).status,401);
    assert.equal((await pick()).status,401);
  } finally {
    await web.close();
    if (running) stop();
    rmSync(host,{recursive:true,force:true});
    rmSync(home,{recursive:true,force:true});
  }
});

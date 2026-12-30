import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync } from "node:fs";
import { readerExercise } from "./reader.mjs";
import { simulateSeason } from "./season-model.ts";
import { summarize } from "./season-summary.ts";

test("Next · la temporada es de solo lectura en HTML y RSC",async t=>{
  // Mismo arranque aislado que el archivo. Sin base de datos ni puerto de la demo.
  const host=mkdtempSync("/tmp/arena-");
  const web=readerExercise(host,null);
  t.after(async()=>{await web.close(); rmdirSync(host);});
  const base=await web.startWeb();
  const season=simulateSeason(17);
  const report=summarize(season);
  const first=season.rows[0];
  const scripts=new Set();

  for (const headers of [{},{RSC:"1"}]) {
    async function page(query,path="") {
      // Next añade _rsc al normalizar las peticiones Flight sin estado del router.
      const suffix=headers.RSC ? (query ? "&_rsc" : "?_rsc") : "";
      const res=await fetch(base+"/temporada"+path+query+suffix,{headers,redirect:"error"});
      assert.equal(res.status,200);
      assert.match(res.headers.get("content-type"),headers.RSC ? /text\/x-component/ : /text\/html/);
      assert.match(res.headers.get("cache-control"),/no-store/);
      assert.equal(res.headers.has("set-cookie"),false);
      const text=await res.text();
      assert.match(text,/Simulación/);
      assert.doesNotMatch(text,/p_yes_bps|prediction_secrets|payload_canonical|ARENA_READER_SOCKET|BEGIN PRIVATE KEY|solscan\.io|arena_demo/);
      for (const [,path] of text.matchAll(/<script[^>]+src="(\/_next\/static\/[^"]+)"/g)) scripts.add(path);
      return text;
    }

    const overview=await page("");
    assert.ok(!overview.includes(report.digest));
    assert.match(overview,/Metodología y evidencia/);
    const methodology=await page("","/metodologia");
    assert.ok(methodology.includes(report.digest));
    assert.ok(methodology.includes(report.total.paired.ocelote));
    assert.ok(!overview.includes(first.snapshot_hash));
    assert.doesNotMatch(overview,/season-list|season-row|Rondas del día/);
    assert.match(overview,/Ver registro del mercado/);
    for (const market of season.manifest.profiles) {
      const filtered=await page("?mercado="+market);
      assert.ok(filtered.includes(Number(report.markets[market].paired.quetzal).toFixed(4)));
      assert.ok((await page("?mercado="+market,"/metodologia")).includes(report.markets[market].paired.quetzal));
      assert.doesNotMatch(filtered,/season-list|season-row|Rondas del día/);
      const path="/"+market.toLowerCase();
      assert.ok(filtered.includes("/temporada"+path));
      const last=await page("?dia=30",path);
      assert.match(last,/Rondas del día/);
      // El HTML también contiene una copia Flight en los scripts de hidratación.
      const rows=headers.RSC ? /"className":"season-row"/g : /class="season-row"/g;
      assert.equal(last.match(rows)?.length,6);
      assert.ok(last.includes("/temporada"+path+"?ronda=180"));
      for (const other of season.manifest.profiles.filter(m=>m!==market)) {
        assert.ok(!last.includes("/temporada/"+other.toLowerCase()+"?ronda="));
      }
      const sample=season.rows.find(r=>r.interval===179 && r.profile===market);
      const entry=await page("?ronda=180",path);
      assert.ok(!entry.includes(sample.snapshot_hash));
      const evidence=await page("?mercado="+market+"&ronda=180","/metodologia");
      assert.ok(evidence.includes(sample.snapshot_hash));
      assert.ok(evidence.includes("/temporada"+path+"?ronda=180"));
      assert.ok(entry.includes("/temporada/metodologia?mercado="+market));
      assert.ok(entry.includes("/temporada"+path+"?dia=30#rondas"));
      assert.ok(last.includes("/temporada?mercado="+market));
    }
    const detail=await page("?mercado=BTC&ronda=1");
    const audit=await page("?mercado=BTC&ronda=1","/metodologia");
    for (const value of [first.snapshot_hash,first.result.digest,first.result.raw.spec_hash]) {
      assert.ok(audit.includes(value) && !detail.includes(value));
    }
    assert.ok(!audit.includes(season.rows[1].snapshot_hash));
    for (const value of [first.ocelote.brier,first.quetzal.brier]) assert.ok(detail.includes(value) && audit.includes(value));
    assert.doesNotMatch(detail,/²|--audit/);
    assert.match(audit,/²/);
    const pending=await page("?mercado=SOL&ronda=3&muestra=faltantes","/metodologia");
    assert.match(pending,/Sin resolver/);
    assert.ok(!pending.includes(season.rows[8].result.digest));
    const invalidMethod=await page("?mercado=SOL&ronda=2&reveal=true","/metodologia");
    assert.match(invalidMethod,/Vista no disponible/);
    assert.ok(!invalidMethod.includes(report.digest));
    assert.ok(!detail.includes(season.rows[1].snapshot_hash));
    assert.match(await page("?mercado=SOL&ronda=180"),/del día siguiente/);

    for (const [path,q] of [["/eur",""],["/BTC",""],["/btc","?mercado=ETH"],["/eth","?reveal=1"],
      ["/sol","?dia=31"],["/btc","?ronda=1&ronda=2"],["/btc","?dia=3&ronda=1"]]) {
      const rejected=await page(q,path);
      assert.match(rejected,/Vista no disponible/);
      assert.ok(!rejected.includes(report.digest));
    }
    assert.match(await page("?ronda=3&muestra=faltantes","/sol"),/Sin resolver/);
    assert.match(await page("?mercado=ETH&dia=2"),/season-list/);
    const hidden=await page("?mercado=SOL&ronda=3&muestra=faltantes");
    assert.match(hidden,/Sin resolver/);
    assert.doesNotMatch(hidden,/probabilities|season-exact|Probabilidad de «sí»/);
    assert.ok(!hidden.includes(season.rows[8].result.digest));
    assert.match(await page("?mercado=BTC&ronda=1&muestra=faltantes"),/Sin pronóstico para esta ronda/);
    for (const q of ["?mercado=BTC&mercado=SOL","?dia=31","?ronda=0","?mercado=ETH&ronda=181",
      "?reveal=true","?seed=19","?muestra=real","?mercado=BTC&ronda=1&dia=1"]) {
      const rejected=await page(q);
      assert.match(rejected,/Vista no disponible/);
      assert.ok(!rejected.includes(report.digest));
      assert.doesNotMatch(rejected,/season-exact|season-trend|Semilla pública/i);
    }
  }
  const guide=await fetch(base+"/guia",{redirect:"error"});
  assert.equal(guide.status,200);
  const html=await guide.text();
  assert.match(html,/Tu voto indica a quién prefieres/);
  assert.match(html,/Ver cómo votar/);
  assert.ok(html.indexOf("confirmar.png")<html.indexOf("registrado.png"));
  assert.doesNotMatch(html,/<img[^>]+voto\.gif/);
  for (const image of ["mercado","apoyo","confirmar","registrado","cierre","brier","voto"]) {
    const gif=image==="voto";
    const path="/guia/"+image+(gif?".gif":".png");
    if (!gif) assert.ok(html.includes(path));
    const res=await fetch(base+path,{redirect:"error"});
    assert.equal(res.status,200);
    assert.equal(res.headers.get("content-type"),gif?"image/gif":"image/png");
    assert.ok((await res.arrayBuffer()).byteLength<250000);
  }
  assert.ok(scripts.size>0);
  for (const src of scripts) {
    const res=await fetch(base+src,{redirect:"error"});
    assert.equal(res.status,200);
    const js=await res.text();
    assert.doesNotMatch(js,/TLATOANI\/LAB-SEED|simulateSeason|prediction_secrets|ARENA_READER_SOCKET/);
    assert.ok(!js.includes(report.digest));
  }
});

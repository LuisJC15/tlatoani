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
    async function page(query) {
      // Next añade _rsc al normalizar las peticiones Flight sin estado del router.
      const suffix=headers.RSC ? (query ? "&_rsc" : "?_rsc") : "";
      const res=await fetch(base+"/temporada"+query+suffix,{headers,redirect:"error"});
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
    assert.ok(overview.includes(report.digest));
    assert.ok(overview.includes(report.total.paired.ocelote));
    assert.ok(!overview.includes(first.snapshot_hash));
    for (const market of season.manifest.profiles) {
      const filtered=await page("?mercado="+market);
      assert.ok(filtered.includes(report.markets[market].paired.quetzal));
    }
    const detail=await page("?mercado=BTC&ronda=1");
    for (const value of [first.snapshot_hash,first.result.digest,first.ocelote.brier,first.quetzal.brier]) {
      assert.ok(detail.includes(value));
    }
    assert.ok(!detail.includes(season.rows[1].snapshot_hash));
    assert.match(await page("?mercado=SOL&ronda=180"),/del día siguiente/);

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
  assert.ok(scripts.size>0);
  for (const src of scripts) {
    const res=await fetch(base+src,{redirect:"error"});
    assert.equal(res.status,200);
    const js=await res.text();
    assert.doesNotMatch(js,/TLATOANI\/LAB-SEED|simulateSeason|prediction_secrets|ARENA_READER_SOCKET/);
    assert.ok(!js.includes(report.digest));
  }
});

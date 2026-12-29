import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { snapshotAt } from "@tlatoani/synthetic-scenarios";
import { canonicalize } from "@tlatoani/protocol-types";
import { makeScenario, project, simulateSeason, simulateMarket } from "./season-model.ts";
import { summarize, remaining } from "./season-summary.ts";

const season = simulateSeason(17);
const report = summarize(season);

describe("Temporada matemática v1", () => {
  it("usa 180 ventanas contiguas de cuatro horas con tres perfiles y dos agentes", () => {
    const {rows,manifest} = season;
    expect(rows).toHaveLength(540);
    expect(new Set(rows.map(r => r.market_id)).size).toBe(540);
    const start = Date.parse(manifest.starts_at);
    expect(Date.parse(manifest.ends_at)-start).toBe(30*86400000);
    expect(rows.every((r,i) => r.interval === Math.floor(i/3) &&
      r.profile === ["BTC","ETH","SOL"][i%3] &&
      Date.parse(r.opens_at) === start+r.interval*14400000 &&
      Date.parse(r.spec.observe_at) === Date.parse(r.opens_at)+14400000 &&
      r.as_of < r.locks_at && r.locks_at < r.spec.observe_at)).toBe(true);
    expect(report.total.paired.n).toBe(540);
    expect(report.total.paired.baseline).toBe("0.25000000");
    for (const market of Object.values(report.markets)) expect(market.paired.n).toBe(180);
    for (const regime of Object.values(report.regimes)) expect(regime.paired.n).toBe(135);
  });

  it("ambos pronostican sobre las mismas 13 observaciones disponibles", () => {
    const scenario = makeScenario(17,0,"BTC");
    const visible = project(scenario);
    expect(visible.observations).toHaveLength(13);
    expect(visible.observations.every(o => o.available_at<=visible.as_of)).toBe(true);
    expect(Object.keys(visible).sort()).toEqual(["as_of","locks_at","market_id","observations","opens_at","source"]);
    expect(Object.isFrozen(visible.observations[0])).toBe(true);
    expect(snapshotAt(scenario,visible.as_of)).toEqual(visible);
    expect(season.rows.every(r => r.ocelote?.snapshot_hash === r.snapshot_hash &&
      r.quetzal?.snapshot_hash === r.snapshot_hash)).toBe(true);
  });

  it("cambiar el futuro modifica la resolución sin alterar el corte ni los pronósticos", () => {
    const scenario = makeScenario(17,0,"ETH");
    const original = simulateMarket(scenario);
    const alternate = structuredClone(scenario);
    const threshold = original.spec.threshold;
    const observations = alternate.observations.map((o,i) => i<13 ? o :
      {...o,price_units:threshold+(original.result?.outcome ? 0 : 1)});
    const changed = simulateMarket({...alternate,observations});
    expect(changed.result?.outcome).not.toBe(original.result?.outcome);
    expect(changed.snapshot_hash).toBe(original.snapshot_hash);
    expect(changed.ocelote?.bps).toBe(original.ocelote?.bps);
    expect(changed.quetzal?.bps).toBe(original.quetzal?.bps);
    expect(changed.spec).toEqual(original.spec);
    expect(() => simulateMarket({...scenario,observations:observations.slice(0,-1)})).toThrow();
  });

  it("rechaza cortes contaminados o con datos que todavía no están disponibles", () => {
    const s = makeScenario(17,1,"SOL");
    const delayed = s.observations.map((o,i) => i===12 ? {...o,available_at:s.locks_at} : o);
    expect(() => project({...s,profile:"BTC"})).toThrow();
    expect(() => project({...s,observations:delayed})).toThrow();
    expect(() => project({...s,observations:s.observations.map(o => ({...o,votes:10}))})).toThrow();
  });

  it("reproduce el registro, aísla semillas y no muta al intercalar mercados", () => {
    const other = simulateSeason(18);
    expect(summarize(other).digest).not.toBe(report.digest);
    expect(other.rows[0]!.snapshot_hash).not.toBe(season.rows[0]!.snapshot_hash);
    expect(other.rows[0]!.market_id).toBe(season.rows[0]!.market_id);
    expect(summarize(simulateSeason(17)).digest).toBe(report.digest);
  });

  it.each([-1,2**32,0.1,NaN])("rechaza semilla %s", seed => {
    expect(() => simulateSeason(seed)).toThrow();
  });

  it("separa faltantes y eventos sin resolver de la muestra pareada", () => {
    const control = simulateSeason(17,true);
    const {total} = summarize(control);
    expect(total.unresolved).toBe(1);
    expect(total.ocelote).toMatchObject({missing:2,n:537});
    expect(total.quetzal).toMatchObject({missing:2,n:537});
    expect(total.paired.n).toBe(536);
    expect(control.rows[0]!.ocelote).toBeNull();
    expect(control.rows[4]!.quetzal).toBeNull();
    expect(control.rows[8]!.result).toBeNull();
    expect(control.rows.every((r,i) => r.snapshot_hash===season.rows[i]!.snapshot_hash &&
      (!r.result || r.result.digest===season.rows[i]!.result?.digest))).toBe(true);
  });

  it("rechaza mercados repetidos, ausentes o fuera de orden", () => {
    const rows = season.rows.slice();
    rows[1] = rows[0]!;
    expect(() => summarize({...season,rows})).toThrow();
    expect(() => summarize({...season,rows:season.rows.slice(1)})).toThrow();
    expect(() => summarize({...season,rows:season.rows.slice().reverse()})).toThrow();
  });

  it("recupera el sufijo exacto y rechaza líneas alteradas o duplicadas", () => {
    const lines = season.rows.map(canonicalize);
    expect(remaining(lines,lines.slice(0,73))).toEqual(lines.slice(73));
    expect(remaining(lines,lines)).toEqual([]);
    expect(() => remaining(lines,[lines[0]!,lines[0]!])).toThrow();
    expect(() => remaining(lines,[lines[0]!+" "])).toThrow();
    expect(() => remaining(lines,[...lines,lines[0]!])).toThrow();
  });
});


it("detecta cambios de corte, resolución, estado o Brier", () => {
  for (const field of ["cut","result","state","score"]) {
    const changed = structuredClone(season);
    const row = changed.rows[0]!;
    if (field==="cut") row.snapshot_hash = "bad";
    if (field==="result") row.result!.raw.units++;
    if (field==="state") row.ocelote = null;
    if (field==="score") row.quetzal!.brier = "0.00000000";
    expect(() => summarize(changed)).toThrow();
  }
});

it("recalcula la media pareada directamente desde los puntos base", () => {
  const control = simulateSeason(17,true);
  const {paired} = summarize(control).total;
  for (const agent of ["ocelote","quetzal"] as const) {
    let sum = 0;
    for (const r of control.rows) {
      if (!r.result || !r.ocelote || !r.quetzal) continue;
      sum += (r[agent]!.bps - (r.result.outcome ? 10000 : 0)) ** 2;
    }
    expect(paired[agent]).toBe((sum/536/100000000).toFixed(8));
  }
});

it("reanuda desde otro proceso y rechaza otra semilla sin emitir filas", () => {
  const script = fileURLToPath(new URL("./season.mjs",import.meta.url));
  const run = (args: string[],input="") => spawnSync(process.execPath,[script,...args],
    {input,encoding:"utf8",maxBuffer:4*1024*1024,timeout:15000});
  const full = run(["--audit"]);
  expect(full.status).toBe(0);
  const prefix = full.stdout.split("\n").slice(0,211).join("\n")+"\n";
  const resumed = run(["--resume"],prefix);
  expect(resumed.status).toBe(0);
  expect(prefix+resumed.stdout===full.stdout).toBe(true);
  const mismatch = run(["--seed=19","--resume"],prefix);
  expect(mismatch.status).toBe(1);
  expect(mismatch.stderr).toContain("Registro parcial incompatible");
  expect(mismatch.stdout).toBe("");
},30000);

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simulateSeason } from "../scripts/season-model.ts";
import { summarize } from "../scripts/season-summary.ts";
import { readSeason } from "./season-reader.ts";

const simulation = simulateSeason(17);
const report = summarize(simulation);
const end = Date.parse(report.manifest.ends_at);
const detail = {mercado:"BTC",ronda:"1"};

beforeEach(()=>{ vi.spyOn(Date,"now").mockReturnValue(end); });
afterEach(()=>{ vi.restoreAllMocks(); });

describe("Temporada de solo lectura",()=>{
  it("bloquea incluso una ronda pasada y la semilla hasta terminar la temporada, con caché",()=>{
    for (const params of [{},detail,{muestra:"faltantes"}]) {
      vi.mocked(Date.now).mockReturnValue(end);
      expect(readSeason(params)).not.toBeNull();
      vi.mocked(Date.now).mockReturnValue(end-1);
      expect(readSeason(params)).toBeNull();
      vi.mocked(Date.now).mockReturnValue(NaN);
      expect(readSeason(params)).toBeNull();
    }
  });

  it("mantiene el agregado total y por mercado, sin publicar todos los pronósticos",()=>{
    for (const mercado of [undefined,...report.manifest.profiles]) {
      const view = readSeason(mercado ? {mercado} : {});
      if (view?.kind!=="overview") throw new Error("Sin resumen");
      expect(view.stats).toEqual(mercado ? report.markets[mercado] : report.total);
      expect(view.season).toMatchObject({digest:report.digest,markets:540,forecasts:1080,days:30});
      expect(view.daily).toHaveLength(30);
      expect(view.rounds).toHaveLength(6);
      expect(view.rounds.every(r=>r.markets.length===(mercado ? 1 : 3))).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(/"bps"|observations|rationale|raw_payload/);
    }
  });

  it("recorre las 540 combinaciones sin cruzar días, huellas ni pronósticos",()=>{
    for (const row of simulation.rows) {
      const view=readSeason({mercado:row.profile,ronda:String(row.interval+1)});
      if (view?.kind!=="detail") throw new Error("Sin detalle");
      expect(view.query.day).toBe(Math.floor(row.interval/6)+1);
      expect(view.detail).toMatchObject({
        market:row.market_id,snapshot:row.snapshot_hash,threshold:row.spec.threshold,
        result:{hash:row.result!.digest,yes:row.result!.outcome,units:row.result!.raw.units},
        ocelote:{state:"shown",bps:row.ocelote!.bps,brier:row.ocelote!.brier},
        quetzal:{state:"shown",bps:row.quetzal!.bps,brier:row.quetzal!.brier},
      });
    }
  });

  it("distingue el control de faltantes, los pares y la ausencia de resultado",()=>{
    const control={muestra:"faltantes"};
    expect(readSeason(control)).toMatchObject({stats:{
      unresolved:1,paired:{n:536},ocelote:{n:537,missing:2},quetzal:{n:537,missing:2},
    }});
    expect(readSeason({...control,...detail})).toMatchObject({
      detail:{ocelote:{state:"missing"},quetzal:{state:"shown"}},
    });
    const hidden=readSeason({...control,mercado:"SOL",ronda:"3"});
    expect(hidden).toMatchObject({detail:{result:null,ocelote:{state:"unresolved"},quetzal:{state:"unresolved"}}});
    expect(JSON.stringify(hidden)).not.toMatch(/"bps"|"brier"|"units"|"yes"/);
    expect(readSeason(detail)).toMatchObject({detail:{ocelote:{state:"shown"}}});
  });

  it.each([
    {mercado:"btc"},{mercado:["ETH","BTC"]},{ronda:"1"},{...detail,ronda:"181"},
    {...detail,ronda:"0"},{...detail,ronda:"01"},{...detail,ronda:"3e0"},{...detail,dia:"2"},
    {dia:"31"},{dia:"0"},{dia:["1","2"]},{muestra:"completa"},{seed:"18"},
    {desde:"todos"},{...detail,desde:"https://example.invalid"},{reveal:"true"},{now:"2099"},
  ])("rechaza la consulta no admitida %#", params=>{
    expect(readSeason(params)).toBeNull();
  });

  it("deniega la lectura si el generador devuelve otra semilla",async()=>{
    vi.resetModules();
    vi.doMock("../scripts/season-model.ts",async importActual=>({
      ...await importActual<typeof import("../scripts/season-model.ts")>(),
      simulateSeason:()=>simulateSeason(18),
    }));
    try {
      const {readSeason:readOther}=await import("./season-reader.ts");
      expect(readOther({})).toBeNull();
    } finally {
      vi.doUnmock("../scripts/season-model.ts");
      vi.resetModules();
    }
  });
});

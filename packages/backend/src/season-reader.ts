import { intervals, profiles, simulateSeason } from "../scripts/season-model.ts";
import { group, summarize } from "../scripts/season-summary.ts";

// Huellas del resumen de referencia y del control de faltantes de la sesión 035.
// No aceptar semillas, relojes, rutas ni registros proporcionados por el navegador.
const digests = {
  complete:"45d4db084ebfbfe8a4c800b0272404ae47630de04ff32e5767fde970c078a219",
  gaps:"7cc7307f4bde09e9576392d9a8e76c1e98cb3781bf534fe434321cc18606589b",
};
type Mode = keyof typeof digests;
type Query = Record<string,string|string[]|undefined>;
const perDay = 6;
const days = intervals/perDay;

function parse(params: Query) {
  const {mercado,ronda,dia,muestra,desde} = params;
  if (!Object.entries(params).every(([k,v]) => ["mercado","ronda","dia","muestra","desde"].includes(k)
      && typeof v==="string")) return null;
  if (muestra!==undefined && muestra!=="faltantes") return null;
  const profile = profiles.find(p => p===mercado);
  if (mercado!==undefined && !profile) return null;
  if (desde!==undefined && (desde!=="todos" || ronda===undefined)) return null;
  if (ronda!==undefined && (!profile || dia!==undefined || typeof ronda!=="string" ||
      !/^[1-9]\d{0,2}$/.test(ronda) || Number(ronda)>intervals)) return null;
  if (dia!==undefined && (typeof dia!=="string" || !/^[1-9]\d?$/.test(dia) || Number(dia)>days)) return null;
  const day = ronda ? Math.ceil(Number(ronda)/perDay) : Number(dia??1);
  return {profile,day,round:ronda ? Number(ronda) : null,all:desde==="todos",gaps:!!muestra};
}

function load(mode: Mode) {
  const season = simulateSeason(17,mode==="gaps");
  const report = summarize(season);
  if (report.digest!==digests[mode]) throw new Error("Registro de temporada incompatible");
  return {report,rows:season.rows};
}

// Caché privada y acotada de las dos simulaciones inmutables. La hora se valida
// en cada lectura, incluso si el registro ya se generó en este proceso.
const cache = new Map<Mode,ReturnType<typeof load>>();

export function readSeason(params: Query) {
  const query = parse(params);
  if (!query) return null;
  try {
    const mode = query.gaps ? "gaps" : "complete";
    const data = cache.get(mode) ?? load(mode);
    cache.set(mode,data);
    const {report,rows} = data;
    const {manifest,digest} = report;
    const now = Date.now();
    // La semilla permite reconstruir toda la serie. No se publica una temporada parcial.
    if (!(Date.parse(manifest.ends_at)<=now) || !rows.every(r =>
      Date.parse(r.locks_at)<=now && Date.parse(r.spec.observe_at)<=now)) return null;

    const season = {digest,seed:manifest.seed,version:manifest.version,generator:manifest.generator,
      resolver:manifest.resolver,models:manifest.agents.map(a=>a.model),intervals,days,
      start:manifest.starts_at,end:manifest.ends_at,markets:report.total.scheduled,
      forecasts:rows.reduce((n,r)=>n+Number(!!r.ocelote)+Number(!!r.quetzal),0)};
    const {profile,day,round} = query;
    if (round && profile) {
      const r = rows.find(item => item.interval===round-1 && item.profile===profile);
      if (!r) return null;
      function forecast(item: typeof rows[number]["ocelote"]) {
        if (!item) return {state:"missing"} as const;
        if (!r?.result || !item.brier) return {state:"unresolved"} as const;
        return {state:"shown",bps:item.bps,brier:item.brier} as const;
      }
      return {kind:"detail",query,season,round,profile,
        detail:{market:r.market_id,cutoff:r.as_of,closed:r.locks_at,observed:r.spec.observe_at,
          snapshot:r.snapshot_hash,threshold:r.spec.threshold,
          result:r.result ? {yes:r.result.outcome,units:r.result.raw.units,hash:r.result.digest,
            spec:r.result.raw.spec_hash} : null,
          ocelote:forecast(r.ocelote),quetzal:forecast(r.quetzal)}} as const;
    }
    const selected = rows.filter(r=>!profile || r.profile===profile);
    const stats = group(selected);
    const daily = Array.from({length:days},(_,i)=>group(selected.filter(r=>
      Math.floor(r.interval/perDay)===i)).paired);
    const rounds = Array.from({length:perDay},(_,i)=>{
      const index = (day-1)*perDay+i;
      const matches = selected.filter(r=>r.interval===index);
      return {number:index+1,opens:matches[0]!.opens_at,markets:matches.map(r=>({
        profile:r.profile,yes:r.result?.outcome??null,missing:!r.ocelote || !r.quetzal,
      }))};
    });
    return {kind:"overview",query,season,stats,daily,rounds} as const;
  } catch {
    return null;
  }
}
export type SeasonView = NonNullable<ReturnType<typeof readSeason>>;

import { canonicalize, hashCanonical } from "@tlatoani/protocol-types";
import { evaluateFixture, exactBrier } from "../src/synthetic-brier.ts";
import { intervals, omissions, profiles, regimes, schedule, type SeasonLab } from "./season-model.ts";

type Row = SeasonLab["rows"][number];
type Agent = "ocelote" | "quetzal";

function validate({manifest,rows}: SeasonLab) {
  const run = hashCanonical("TLATOANI/LAB-MANIFEST/v1",manifest);
  if (rows.length!==intervals*profiles.length) throw new Error("Calendario incompleto");
  const ids = new Set<string>();
  for (const [index,row] of rows.entries()) {
    const expected = schedule(Math.floor(index/profiles.length),profiles[index%profiles.length]!);
    if (row.run!==run || ids.has(row.market_id) || row.market_id!==expected.market_id ||
        row.profile!==expected.profile || row.interval!==expected.interval || row.regime!==expected.regime ||
        row.opens_at!==expected.opens_at || row.locks_at!==expected.locks_at ||
        !(row.opens_at<=row.as_of && row.as_of<row.locks_at && row.locks_at<row.spec.observe_at)) {
      throw new Error("Mercado repetido o calendario incompatible");
    }
    ids.add(row.market_id);
    const absent = omissions(index,manifest.gaps);
    if ((row.result===null)!==absent.unresolved || (row.ocelote===null)!==absent.ocelote ||
        (row.quetzal===null)!==absent.quetzal) throw new Error("Cobertura incompatible");
    if (row.result) {
      const audit = evaluateFixture(row.market_id,row.spec,row.result.raw);
      if (audit.digest!==row.result.digest || audit.outcome!==row.result.outcome) {
        throw new Error("Resolución incompatible");
      }
    }
    for (const forecast of [row.ocelote,row.quetzal]) {
      if (forecast && (forecast.snapshot_hash!==row.snapshot_hash ||
          forecast.brier!==(row.result ? exactBrier(forecast.bps,row.result.outcome) : null))) {
        throw new Error("Corte o Brier incompatible");
      }
    }
  }
}

// Sumas enteras en cienmillonésimas. Solo se redondea al presentar la media.
function stats(rows: Row[], agent: Agent) {
  let sum = 0n;
  let n = 0;
  for (const row of rows) {
    const value = row[agent]?.brier;
    if (value) {
      sum += BigInt(value.slice(2));
      n++;
    }
  }
  const mean = n===0 ? null : "0."+((sum+BigInt(Math.floor(n/2)))/BigInt(n)).toString().padStart(8,"0");
  return {n,missing:rows.filter(r => !r[agent]).length,sum_1e8:sum.toString(),mean};
}

export function group(rows: Row[]) {
  const resolved = rows.filter(r => r.result);
  const paired = resolved.filter(r => r.ocelote && r.quetzal);
  const yes = resolved.filter(r => r.result!.outcome).length;
  return {
    scheduled:rows.length,unresolved:rows.length-resolved.length,yes,no:resolved.length-yes,
    ties:resolved.filter(r => r.result!.raw.units===r.spec.threshold).length,
    ocelote:stats(resolved,"ocelote"),quetzal:stats(resolved,"quetzal"),
    paired:{n:paired.length,ocelote:stats(paired,"ocelote").mean,quetzal:stats(paired,"quetzal").mean,
      baseline:paired.length ? exactBrier(5000,true) : null},
  };
}

export function summarize(season: SeasonLab) {
  validate(season);
  const {manifest,rows} = season;
  return {
    manifest,digest:hashCanonical("TLATOANI/LAB-LEDGER/v1",season),total:group(rows),
    markets:Object.fromEntries(profiles.map(p => [p,group(rows.filter(r => r.profile===p))])),
    regimes:Object.fromEntries(regimes.map(g => [g,group(rows.filter(r => r.regime===g))])),
  };
}

// El prefijo procede de una ejecución anterior. No se confía en sus resultados.
export function remaining(lines: string[], prefix: string[]) {
  if (prefix.some((line,i) => line!==lines[i])) throw new Error("Registro parcial incompatible");
  return lines.slice(prefix.length);
}

export function ledger(season: SeasonLab) {
  validate(season);
  return season.rows.map(canonicalize);
}

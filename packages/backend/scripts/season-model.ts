import { runSyntheticForecast, type Assignment } from "@tlatoani/agent-runtime";
import { computeSpecHash, hashCanonical } from "@tlatoani/protocol-types";
import { generateScenario, snapshotAt, type Scenario } from "@tlatoani/synthetic-scenarios";
import { ocelote, quetzal } from "../../synthetic-scenarios/src/strategy-fixture.ts";
import { evaluateFixture, exactBrier } from "../src/synthetic-brier.ts";

// Parámetros públicos de una prueba matemática. Nunca se usan como reglas de temporada.
export const profiles = ["BTC","ETH","SOL"] as const;
export const regimes = ["neutral","drift_up","drift_down","alternating"] as const;
export const intervals = 30*24/4;
const origin = Date.parse("2026-02-01T00:00:00Z");
const step = 900_000;
const at = (interval: number, point: number) =>
  new Date(origin+(16*interval+point)*step).toISOString().replace(".000Z","Z");

export function schedule(interval: number, profile: Scenario["profile"]) {
  if (!Number.isInteger(interval) || interval<0 || interval>=intervals || !profiles.includes(profile)) {
    throw new Error("Intervalo o perfil inválido");
  }
  const opens_at = at(interval,0);
  // UUID v8 independiente de la semilla, el régimen y el resultado.
  const h = hashCanonical("TLATOANI/LAB-MARKET/v1",{opens_at,profile});
  const market_id = [h.slice(0,8),h.slice(8,12),"8"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
  return {profile,interval,market_id,opens_at,locks_at:at(interval,13),
    regime:regimes[Math.floor(interval/45)]!};
}

type Window = Scenario & ReturnType<typeof schedule>;

export function makeScenario(seed: number, interval: number, profile: Scenario["profile"]): Window {
  if (!Number.isInteger(seed) || seed<0 || seed>0xffff_ffff) throw new Error("Semilla pública inválida");
  const slot = schedule(interval,profile);
  const bytes = Buffer.from(hashCanonical("TLATOANI/LAB-SEED/v1",{seed}),"hex");
  const base = generateScenario({
    source:"synthetic",version:1,profile,market_id:slot.market_id,
    opens_at:slot.opens_at,starts_at:slot.opens_at,locks_at:slot.locks_at,
    count:17,step_seconds:step/1000,delay_seconds:0,initial_price_units:500,
  },bytes);
  // Cada desplazamiento depende solo del índice y del régimen prefijado.
  const observations = base.observations.map((p,i) => {
    const offset = {neutral:0,drift_up:i,drift_down:-i,alternating:4*(i%2)}[slot.regime];
    return Object.freeze({...p,price_units:p.price_units+offset});
  });
  return Object.freeze({...base,...slot,observations:Object.freeze(observations)});
}

export function project(s: Window) {
  const expected = schedule(s.interval,s.profile);
  if (s.market_id!==expected.market_id || s.opens_at!==expected.opens_at ||
      s.locks_at!==expected.locks_at || s.regime!==expected.regime) {
    throw new Error("Identidad de escenario incompatible");
  }
  const snapshot = snapshotAt(s,at(s.interval,12));
  if (snapshot.observations.length!==13 || snapshot.observations.some((o,i) =>
    o.observed_at!==at(s.interval,i) || o.available_at!==o.observed_at)) {
    throw new Error("Corte incompleto o fuera de secuencia");
  }
  return snapshot;
}

// La función que determina el resultado no recibe pronósticos ni asignaciones.
function resolve(s: Window, spec: ReturnType<typeof rule>) {
  const last = s.observations[16];
  if (s.observations.length!==17 || !last || last.observed_at!==spec.observe_at ||
      last.available_at!==spec.observe_at || spec.observe_at<=s.locks_at ||
      s.observations.slice(13).some((p,i) => p.observed_at!==at(s.interval,i+13) ||
        p.available_at!==p.observed_at)) throw new Error("Tramo reservado inválido");
  const raw = {v:1,market_id:s.market_id,source:spec.source,series_id:spec.series_id,
    spec_hash:computeSpecHash(spec),observed_at:last.observed_at,units:last.price_units};
  const {digest,outcome} = evaluateFixture(s.market_id,spec,raw);
  return {raw,digest,outcome};
}

function rule(s: Window, threshold: number) {
  return {source:"tlatoani_fixture",series_id:"lab_"+s.profile,observe_at:at(s.interval,16),
    comparison:"gt",threshold,scale:0,void_after_hours:1} as const;
}

// El control depende de la posición fija, nunca de la señal ni del resultado.
export function omissions(position: number, gaps: boolean) {
  return {ocelote:gaps && (position===0 || position===9),
    quetzal:gaps && (position===4 || position===9),unresolved:gaps && position===8};
}

export function simulateMarket(s: Window, gaps=false) {
  const snapshot = project(s);
  const spec = rule(s,snapshot.observations.at(-1)!.price_units);
  const hash = hashCanonical("TLATOANI/SYNTHETIC-SNAPSHOT/v1",snapshot);
  const position = s.interval*profiles.length+profiles.indexOf(s.profile);
  const absent = omissions(position,gaps);
  function predict(assignment: Assignment) {
    const forecast = runSyntheticForecast(snapshot,assignment);
    if (forecast.snapshot_hash!==hash || forecast.llm_calls!==0) throw new Error("Entrada de agente incompatible");
    return forecast.payload.p_yes_bps;
  }
  const a = absent.ocelote ? null : predict(ocelote);
  const b = absent.quetzal ? null : predict(quetzal);
  // El reloj virtual avanza al instante de observación después de ambos pronósticos.
  const result = absent.unresolved ? null : resolve(s,spec);
  const score = (bps: number | null) => bps===null ? null : {
    snapshot_hash:hash,bps,brier:result ? exactBrier(bps,result.outcome) : null,
  };
  return {...schedule(s.interval,s.profile),as_of:snapshot.as_of,snapshot_hash:hash,
    spec,result,ocelote:score(a),quetzal:score(b)};
}

export function simulateSeason(seed: number, gaps=false) {
  const manifest = {
    source:"synthetic",version:"season_lab_v1",generator:1,resolver:"synthetic_v1",
    seed,gaps,intervals,profiles,regimes,starts_at:at(0,0),ends_at:at(intervals,0),
    step_seconds:step/1000,cutoff_index:12,lock_index:13,observe_index:16,
    agents:[ocelote,quetzal].map(({agent,version,revision}) => ({
      id:agent.id,revision,version:version.version,version_id:version.id,
      model:version.config.model_id,config_hash:version.config_hash,
    })),
  };
  const run = hashCanonical("TLATOANI/LAB-MANIFEST/v1",manifest);
  const rows = [];
  for (let i=0; i<intervals; i++) {
    for (const profile of profiles) {
      rows.push({run,...simulateMarket(makeScenario(seed,i,profile),gaps)});
    }
  }
  return {manifest,rows};
}

export type SeasonLab = ReturnType<typeof simulateSeason>;

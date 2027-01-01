import "./offline.mjs";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { signerAddress } from "@tlatoani/arena-client";
import { syntheticRpc } from "../../arena-client/scripts/synthetic-rpc.mjs";
import { storeSyntheticPair } from "../src/agent-pair.ts";
import { submitStored } from "../src/submit.ts";
import { verifyPrediction } from "../src/verify.ts";
import { revealPrediction } from "../src/reveal.ts";
import { resolveSynthetic, scoreSynthetic } from "../src/synthetic-resolution.ts";
import { addLabMarket, iso, laboratory, pair, pin, seedLab } from "./agent-lab.mjs";
import { makeScenario, project, simulateSeason } from "./season-model.ts";

test("4.6 · muestra fija de la temporada frente al backend 4.4 y 4.5", async t => {
  const {rows} = simulateSeason(17);
  // Primer intervalo de cada régimen, rotando los tres perfiles sin consultar los resultados.
  const sample = [0,45,90,135].map((interval,i) => rows[interval*3+i%3]);
  const {publicKey,privateKey} = generateKeyPairSync("rsa",{modulusLength:3072});
  const signer = () => crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const [authority,...agents] = await Promise.all([signer(),signer(),signer()]);
  const rpc = await syntheticRpc(await signerAddress(authority.publicKey));
  const lab = await laboratory(t,{scoring:true});
  const {db,writer,verifier,opener,resolver} = lab.sessions;
  const clock = await seedLab(db,rpc,agents,13*900-10);
  const attempts = [];
  for (const row of sample) {
    const {market_id:id,interval,profile} = row;
    const scenario = makeScenario(17,interval,profile);
    const cut = project(scenario);
    const final = scenario.observations.at(-1);
    // Trasladar el corte al reloj real. El laboratorio observa al cierre.
    const shift = date => iso(clock.opens+(Date.parse(date)-Date.parse(cut.opens_at))/1000);
    const input = {...cut,opens_at:shift(cut.opens_at),locks_at:shift(cut.locks_at),as_of:shift(cut.as_of),
      observations:cut.observations.map(o => ({...o,
        observed_at:shift(o.observed_at),available_at:shift(o.available_at)}))};
    await addLabMarket(db,rpc,clock,id,profile,cut.observations.at(-1).price_units,0);
    const raw = await pin(db,id,final.price_units);
    const receipts = await storeSyntheticPair(writer[0],id,input,pair(1),publicKey);
    for (const [i,receipt] of receipts.entries()) {
      await submitStored(writer[0],receipt.id,{authority,agent:agents[i]});
      await verifyPrediction(verifier[0],receipt.id);
      await assert.rejects(revealPrediction(opener[0],receipt.id,() => privateKey),/no revelable/);
    }
    attempts.push({row,receipts,raw});
  }
  assert.equal(rpc.sends,8);
  await db.query("SELECT pg_sleep(greatest(0,$1 - extract(epoch FROM clock_timestamp())))",[clock.locks]);
  rpc.time = clock.locks;
  for (const {row,receipts,raw} of attempts) {
    const id = await resolveSynthetic(resolver[0],row.market_id,raw);
    const {rows:[result]} = await db.query("SELECT outcome_yes FROM resolutions WHERE id=$1",[id]);
    assert.equal(result.outcome_yes,row.result.outcome);
    for (const [i,receipt] of receipts.entries()) {
      await revealPrediction(opener[0],receipt.id,() => privateKey);
      const {rows:[p]} = await db.query("SELECT p_yes_bps FROM final_predictions WHERE id=$1",[receipt.id]);
      assert.equal(p.p_yes_bps,[row.ocelote.bps,row.quetzal.bps][i]);
    }
    const scores = await scoreSynthetic(resolver[0],row.market_id);
    assert.deepEqual(scores.map(s => s.brier),[row.ocelote.brier,row.quetzal.brier]);
  }

  const restarted = await lab.restart();
  for (const {row} of attempts) {
    const checked = await scoreSynthetic(restarted.resolver[0],row.market_id);
    assert.deepEqual(checked.map(s => s.brier),[row.ocelote.brier,row.quetzal.brier]);
  }
  assert.equal((await restarted.db.query("SELECT 1 FROM synthetic_brier")).rowCount,8);
  assert.equal(rpc.sends,8);
  t.diagnostic("4 regímenes · 8 compromisos, aperturas y Brier coincidentes tras reinicio");
});

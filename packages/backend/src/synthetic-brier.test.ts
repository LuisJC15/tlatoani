import { describe, expect, it } from "vitest";
import { brierScore, computeSpecHash } from "@tlatoani/protocol-types";
import { exactBrier, evaluateFixture } from "./synthetic-brier.ts";

describe("Brier sintético exacto", () => {
  it.each([
    [6500,true,"0.12250000"], [6500,false,"0.42250000"],
    [1,false,"0.00000001"], [9999,true,"0.00000001"],
    [1,true,"0.99980001"], [9999,false,"0.99980001"],
  ] as const)("calcula %i con resultado %s", (p,y,expected) => {
    expect(exactBrier(p,y)).toBe(expected);
  });
  it("coincide con el contrato numérico en todo el dominio", () => {
    for (let p=1; p<10000; p++) {
      for (const y of [true,false]) {
        if (exactBrier(p,y)!==brierScore(p,y).toFixed(8)) throw new Error("Brier divergente");
      }
    }
  });
  it.each([0,10000,1.1,NaN])("rechaza %s", p => expect(() => exactBrier(p,true)).toThrow());
  it("rechaza un resultado ausente", () => expect(() => exactBrier(5000,null as never)).toThrow());
});

const market = "11111111-1111-4111-8111-111111111111";
const spec = {source:"tlatoani_fixture",series_id:"lab_BTC",observe_at:"2026-01-01T10:00:00Z",
  comparison:"gt",threshold:50000,scale:2,void_after_hours:1};
const evidence = {v:1,market_id:market,spec_hash:computeSpecHash(spec),source:spec.source,
  series_id:spec.series_id,observed_at:spec.observe_at,units:500};

describe("Resolución sintética v1", () => {
  it.each([["gt",false],["gte",true],["lt",false],["lte",true]] as const)(
    "respeta la igualdad de escala con %s", (comparison,y) => {
      const rule = {...spec,comparison};
      const raw = {...evidence,spec_hash:computeSpecHash(rule)};
      expect(evaluateFixture(market,rule,raw).outcome).toBe(y);
    });
  it.each([{source:"externa"},{series_id:"lab_ETH"},{observed_at:"2026-01-01T09:59:59Z"},
    {market_id:"otro"},{spec_hash:"0".repeat(64)},{units:null},{units:1.5},{units:2**53},
    {v:2},{outcome_yes:true},{votes:50}])("rechaza evidencia incompatible %#", change => {
    expect(() => evaluateFixture(market,spec,{...evidence,...change})).toThrow();
  });
  it("no depende del orden de campos", () => {
    const reversed = Object.fromEntries(Object.entries(evidence).reverse());
    expect(evaluateFixture(market,spec,reversed)).toEqual(evaluateFixture(market,spec,evidence));
  });
});

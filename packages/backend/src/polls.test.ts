import { describe, it, expect } from "vitest";
import { market, roundId, vote } from "./polls.ts";

describe("entrada de la demo del público",()=>{
  it("limita el catálogo a los tres mercados sintéticos",()=>{
    expect(["BTC","ETH","SOL"].every(market)).toBe(true);
    for (const bad of ["btc","SOL ","USD",["BTC"],null,undefined]) expect(market(bad)).toBe(false);
  });
  it("rechaza números ambiguos o fuera del rango admitido",()=>{
    expect(roundId("9990856")).toBe(true);
    for(const bad of [0,"0","01","1e5","1.0","-1","1234567890",["1"]]) expect(roundId(bad)).toBe(false);
  });
  it("falla antes de consultar el almacenamiento si la sesión o el agente son inválidos",async()=>{
    expect(await vote(undefined,"BTC","1","ocelote")).toBe("expired");
    expect(await vote("x","BTC","1","quetzal")).toBe("expired");
    expect(await vote(undefined,"BTC","1","ambos")).toBe("invalid");
  });
});

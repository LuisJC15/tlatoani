import { address } from "@solana/addresses";
import { isSignerRole, isWritableRole, type Instruction } from "@solana/instructions";
import { describe, expect, it } from "vitest";
import vectors from "../../../chain/simulator/tests/client_vectors.json";
import {
  ARENA_PROGRAM, configPda, marketPda, commitmentPda, createArenaClient,
  createMarketInstruction, commitPredictionInstruction, revisePredictionInstruction,
} from "./index.ts";

const authority = address(vectors.authority);
const agent = address(vectors.agent);
const marketId = "12345678-9abc-4def-8012-3456789abcde";
const prediction = { authority, agent, marketId, commitmentHash: "05".repeat(32) };
const spec = {
  source: "banxico_sie", series_id: "SF43718", observe_at: "2026-12-01T18:00:00Z",
  comparison: "gt", threshold: 201234, scale: 4, void_after_hours: 48,
} as const;
const market = {
  id: marketId, season_id: "55555555-5555-4555-8555-555555555555",
  question: "¿Superará el tipo de cambio el umbral?", description: null,
  status: "draft", category: "macro", opens_at: "2026-11-25T00:00:00Z",
  locks_at: "2026-11-30T23:59:00Z", resolves_at: "2026-12-01T20:00:00Z",
  created_at: "2026-11-22T12:00:00Z", resolution_spec: spec,
  spec_hash: "3881eaf27315f761f265bdabb598963685d906047fcb6ffdbcf58246b40a4e96",
} as const;

function checkInstruction(ix: Instruction, expected: typeof vectors.create) {
  expect(ix.programAddress).toBe(vectors.program);
  expect(ix.accounts?.map(a => [a.address, isSignerRole(a.role), isWritableRole(a.role)]))
    .toEqual(expected.accounts);
  expect(Buffer.from(ix.data!).toString("base64")).toBe(expected.data);
}

describe("compatibilidad con Anchor", () => {
  it("deriva las tres PDA con el bump canónico", async () => {
    expect(ARENA_PROGRAM).toBe(vectors.program);
    expect(await configPda()).toEqual(vectors.config);
    expect(await marketPda(marketId)).toEqual(vectors.market);
    expect(await commitmentPda(marketId, agent)).toEqual(vectors.commitment);
  });
  it("codifica los datos y permisos exactos de las tres instrucciones", async () => {
    checkInstruction(await createMarketInstruction(authority, market), vectors.create);
    checkInstruction(await commitPredictionInstruction(prediction), vectors.commit);
    checkInstruction(await revisePredictionInstruction({
      ...prediction, commitmentHash: "06".repeat(32), revision: 2,
    }), vectors.revise);
  });
  it("valida la especificación y los segundos antes de crear el mercado", async () => {
    await expect(createMarketInstruction(authority, { ...market, spec_hash: "ab".repeat(32) })).rejects.toThrow();
    await expect(createMarketInstruction(authority, { ...market, locks_at: "2026-11-30T23:59:00.1Z" })).rejects.toThrow();
  });
  it.each([0, 1, 1.5, 2 ** 32])("rechaza revisión inválida %s", async revision => {
    await expect(revisePredictionInstruction({ ...prediction, revision })).rejects.toThrow();
  });
  it.each(["00".repeat(32), "ff", "zz".repeat(32)])("rechaza hash %s", async commitmentHash => {
    await expect(commitPredictionInstruction({ ...prediction, commitmentHash })).rejects.toThrow();
  });
  it("rechaza claves idénticas y UUID mal formado", async () => {
    await expect(commitPredictionInstruction({ ...prediction, agent: authority })).rejects.toThrow();
    await expect(marketPda("0000")).rejects.toThrow();
  });
});

function account(data: string) {
  return { owner: ARENA_PROGRAM, executable: false, data: Buffer.from(data, "base64") };
}

describe("lectura de cuentas", () => {
  it("decodifica cuentas serializadas por Rust", async () => {
    const client = createArenaClient(async key => {
      if (key === vectors.config[0]) return account(vectors.configData);
      if (key === vectors.market[0]) return account(vectors.marketData);
      if (key === vectors.commitment[0]) return account(vectors.commitmentData);
      throw new Error("PDA inesperada");
    });
    expect(await client.getConfig()).toMatchObject({ authority, bump: vectors.config[1] });
    expect(await client.getMarket(marketId)).toMatchObject({
      marketId, locksAt: 1796083140n, observeAt: 1796148000n, createdAt: 1796000000n, specHash: market.spec_hash,
    });
    expect(await client.getCommitment(marketId, agent)).toMatchObject({
      market: vectors.market[0], agent, commitmentHash: "06".repeat(32), revision: 2,
      firstCommittedAt: 1796000001n, lastCommittedAt: 1796000002n,
    });
  });
  it("distingue ausencia de un error de transporte", async () => {
    expect(await createArenaClient(async () => null).getConfig()).toBeNull();
    await expect(createArenaClient(async () => { throw new Error("RPC"); }).getConfig()).rejects.toThrow("RPC");
  });
  it("rechaza propietario, ejecutable, longitud, discriminador y bump incorrectos", async () => {
    const valid = account(vectors.configData);
    for (const bad of [
      { ...valid, owner: agent }, { ...valid, executable: true },
      { ...valid, data: valid.data.subarray(1) },
      { ...valid, data: Buffer.from(valid.data).fill(0, 0, 8) },
      { ...valid, data: Buffer.from(valid.data).fill(0, 40) },
    ]) await expect(createArenaClient(async () => bad).getConfig()).rejects.toThrow();
  });
  it("rechaza datos de otro agente o mercado aunque el bump sea el correcto", async () => {
    const invalid = (data: string) => ({ ...account(data), data: Buffer.from(data, "base64").fill(0, 8, 24) });
    await expect(createArenaClient(async () => invalid(vectors.marketData)).getMarket(marketId)).rejects.toThrow();
    await expect(createArenaClient(async () => invalid(vectors.commitmentData)).getCommitment(marketId, agent)).rejects.toThrow();
  });
});

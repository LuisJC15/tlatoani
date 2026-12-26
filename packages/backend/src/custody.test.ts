import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { Client } from "pg";
import { canonicalJson, computeCommitment } from "@tlatoani/protocol-types";
import { seal, unseal, storePrediction } from "./custody.ts";
import round from "../scripts/round.json" with { type: "json" };

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const id = randomUUID();
const salt = randomBytes(32);
const payload = { v: 1 as const, agent_id: round.agentId, agent_version: 1,
  market_id: round.market.id, config_hash: round.configHash, revision: 2,
  p_yes_bps: 5400, rationale: "Ensayo sintético de revisión" };
const row = { id, ...seal(id,payload,salt,publicKey) };

it("recupera JSON canónico y sal y conserva el compromiso", () => {
  const opened = unseal(row,privateKey);
  expect(opened.canonical === canonicalJson(payload)).toBe(true);
  expect(opened.salt.equals(salt)).toBe(true);
  expect(row.commitment).toBe(computeCommitment(payload,salt.toString("hex")));
  expect(row.sealed.includes(salt)).toBe(false);
  expect(row.sealed.includes(payload.rationale)).toBe(false);
  expect(row.sealed.equals(seal(id,payload,salt,publicKey).sealed)).toBe(false);
});

it.each([0,1,385,397,430,-1])("rechaza alteración en posición %i", index => {
  const sealed = Buffer.from(row.sealed);
  const pos = index < 0 ? sealed.length + index : index;
  sealed[pos] = sealed[pos]! ^ 1;
  expect(() => unseal({...row,sealed},privateKey)).toThrow();
});

it("rechaza sustitución entre intentos o revisiones", () => {
  const other = seal(id,{...payload,revision:1},salt,publicKey);
  expect(() => unseal({...row,id:randomUUID()},privateKey)).toThrow();
  expect(() => unseal({...row,commitment:other.commitment},privateKey)).toThrow();
  expect(() => unseal({...row,sealed:other.sealed},privateKey)).toThrow();
});

it("rechaza otra clave, identificador y formato truncado", () => {
  const other = generateKeyPairSync("rsa",{modulusLength:3072});
  expect(() => unseal(row,other.privateKey)).toThrow();
  expect(() => unseal({...row,keyId:"desconocida"},privateKey)).toThrow();
  expect(() => unseal({...row,sealed:row.sealed.subarray(0,10)},privateKey)).toThrow();
});

it("no persiste una versión cuya configuración fue manipulada", async () => {
  const query = vi.fn().mockResolvedValue({rows:[{config:{...round.agentConfig,instructions:"otra"}}]});
  await expect(storePrediction({query} as unknown as Client,payload,publicKey)).rejects.toThrow("Versión");
  expect(query).toHaveBeenCalledTimes(1);
});

it("genera compromisos independientes sin entregar texto abierto a SQL", async () => {
  const query = vi.fn().mockResolvedValue({rows:[{id:randomUUID(),config:round.agentConfig}]});
  const db = {query} as unknown as Client;
  const first = await storePrediction(db,payload,publicKey);
  const second = await storePrediction(db,payload,publicKey);
  expect(first.commitment).not.toBe(second.commitment);
  expect(JSON.stringify(query.mock.calls).includes(payload.rationale)).toBe(false);
});

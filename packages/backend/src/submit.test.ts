import { beforeEach, expect, it, vi } from "vitest";
import type { Client } from "pg";
import { submitStored } from "./submit.ts";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("@tlatoani/arena-client", () => ({prepareDevnetTransaction:prepare, signerAddress:async () => "agent"}));
const signers = {agent:{},authority:{}} as Parameters<typeof submitStored>[2];
const query = vi.fn();
const db = {query} as unknown as Client;
const attempt = {market_id:"market",revision:1,hash:"hash",active:true,commit_status:"pending"};
const sendAndConfirm = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  prepare.mockResolvedValue({signature:"tx",sendAndConfirm});
  query.mockResolvedValue({rowCount:1,rows:[attempt]});
});

it.each([1,2])("registra antes del envío y usa el compromiso de la revisión %i", async revision => {
  query.mockResolvedValueOnce({rows:[{...attempt,revision}]});
  expect(await submitStored(db,"id",signers)).toBe("tx");
  expect(prepare).toHaveBeenCalledWith(signers.authority,{
    agent:signers.agent,marketId:"market",commitmentHash:"hash",
    ...revision === 1 ? {kind:"commit"} : {kind:"revise",revision},
  });
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining("commit_tx IS NULL"),["id","tx"]);
  expect(query.mock.invocationCallOrder[1]!).toBeLessThan(sendAndConfirm.mock.invocationCallOrder[0]!);
});

it("si falla la simulación no escribe la firma", async () => {
  prepare.mockRejectedValueOnce(new Error("Simulación"));
  await expect(submitStored(db,"id",signers)).rejects.toThrow("Simulación");
  expect(query).toHaveBeenCalledOnce();
  expect(sendAndConfirm).not.toHaveBeenCalled();
});

it("si se pierde la carrera o cierra durante la firma no envía", async () => {
  query.mockResolvedValueOnce({rows:[attempt]}).mockResolvedValueOnce({rowCount:0});
  await expect(submitStored(db,"id",signers)).rejects.toThrow("concurrente");
  expect(sendAndConfirm).not.toHaveBeenCalled();
});

it("un timeout conserva la firma sin reenvío", async () => {
  sendAndConfirm.mockRejectedValueOnce(new Error("Timeout"));
  await expect(submitStored(db,"id",signers)).rejects.toThrow("Timeout");
  query.mockResolvedValueOnce({rows:[{...attempt,commit_tx:"tx"}]});
  expect(await submitStored(db,"id",signers)).toBe("tx");
  expect(sendAndConfirm).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledOnce();
});

it.each([undefined,{...attempt,active:false},{...attempt,commit_status:"failed"}])(
  "rechaza agente ajeno, mercado cerrado o intento fallido %#", async row => {
    query.mockResolvedValueOnce({rows:[row]});
    await expect(submitStored(db,"id",signers)).rejects.toThrow();
    expect(prepare).not.toHaveBeenCalled();
  });

it("dos firmantes concurrentes solo envían la firma reservada", async () => {
  let reserved: string | undefined;
  query.mockImplementation(async (sql:string, args:string[]) => {
    if (sql.includes("SELECT")) return {rows:[attempt]};
    if (reserved) return {rowCount:0};
    reserved = args[1];
    return {rowCount:1};
  });
  const first = vi.fn();
  const second = vi.fn();
  prepare.mockResolvedValueOnce({signature:"first",sendAndConfirm:first})
    .mockResolvedValueOnce({signature:"second",sendAndConfirm:second});
  const results = await Promise.allSettled([submitStored(db,"id",signers),submitStored(db,"id",signers)]);
  expect(results.filter(r => r.status === "fulfilled")).toEqual([{status:"fulfilled",value:reserved}]);
  expect(first.mock.calls.length + second.mock.calls.length).toBe(1);
  expect(reserved === "first" ? first : second).toHaveBeenCalledOnce();
});

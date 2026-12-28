import { beforeEach, expect, it, vi } from "vitest";
import { ARENA_PROGRAM } from "./addresses.ts";
import history from "./history.test.json" with {type:"json"};
import { assertFinalizedReceipts, verifyDevnetMarket, verifyDevnetPrediction } from "./verification.ts";
import fixture from "./devnet.test.json" with { type: "json" };

const rpc = vi.hoisted(() => ({ getGenesisHash: vi.fn(), getSignatureStatuses: vi.fn(), getTransaction: vi.fn(), getMultipleAccounts: vi.fn() }));
vi.mock("@solana/rpc", () => ({ createSolanaRpc: () => rpc }));
const response = (data: unknown) => ({ send: async () => data });
const first = fixture.transactions[0]!;
const second = fixture.transactions[1]!;
const input = {
  tx: first.signature, agent: "DvDXExW4KJYW4tu6j2aLz93Zt9M3E9vLakMBk4EgmdXH",
  marketId: "fb5bf5c4-596b-48c6-8fe9-4824333044e2",
  marketPda: "8YqTWiRZqxKRe5RDo9FswuFSg1UsyZYqi9gcMTHtYPHy",
  specHash: "f3552279be90fcbf8a7a74fc7ec2ca6d034d0e41aafdee28bca48b19febb09fe",
  opensAt: 1797978078n, locksAt: 1797978228n, observeAt: 1797978258n,
  commitmentHash: "0a91ec0870a08a6a94f959baffa147d7f2e30cf3a12a164105a1c0c9242802bc",
  revision: 1,
};
const receipt = (t = first) => ({
  slot: BigInt(t.slot), blockTime: BigInt(t.blockTime), meta: { err: null }, transaction: [t.wire,"base64"],
});

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getGenesisHash.mockReturnValue(response("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"));
  rpc.getTransaction.mockReturnValue(response(receipt()));
  rpc.getMultipleAccounts.mockReturnValue(clock(input.locksAt));
});

it("valida la primera firma aunque la PDA ya tenga la revisión 2", async () => {
  expect(await verifyDevnetPrediction(input)).toEqual({ tx: input.tx, slot: 536012242n, blockTime: 1797978082n });
  expect(rpc.getTransaction).toHaveBeenCalledWith(input.tx, expect.objectContaining({ commitment: "finalized" }));
});

it("conserva el block time de la revisión, distinto del reloj de la PDA", async () => {
  rpc.getTransaction.mockReturnValue(response(receipt(second)));
  const revised = { ...input, revision: 2, tx: second.signature,
    commitmentHash: "23d0d3137737938fd991396d8fb2ebc9d130a7a0e67fb2d8d74fa4803110ca9b" };
  expect((await verifyDevnetPrediction(revised)).blockTime).toBe(1797978086n);
  await expect(verifyDevnetPrediction({ ...revised, commitmentHash: input.commitmentHash })).rejects.toThrow("Estado");
  await expect(verifyDevnetPrediction({ ...revised, revision: 1 })).rejects.toThrow("Mensaje");
});

it.each([
  { tx: second.signature }, { revision: 3 }, { commitmentHash: "ab".repeat(32) },
  { specHash: "ab".repeat(32) }, { agent: ARENA_PROGRAM }, { marketPda: ARENA_PROGRAM },
  { observeAt: input.observeAt + 1n }, { locksAt: input.locksAt + 1n }, { opensAt: 1797978083n },
])("rechaza referencias incompatibles %o", async patch => {
  await expect(verifyDevnetPrediction({ ...input, ...patch })).rejects.toThrow();
});

it.each([null, { meta: null }, { meta: { err: "failed" } }, { slot: 0n }, { blockTime: null },
  { blockTime: input.locksAt }])("rechaza recibos inválidos %o", async patch => {
  rpc.getTransaction.mockReturnValue(response(patch && { ...receipt(), ...patch }));
  await expect(verifyDevnetPrediction(input)).rejects.toThrow(/evidencia|ventana/);
});

it("verifica la segunda firma aun si el pagador y el mensaje coinciden", async () => {
  const bytes = Buffer.from(first.wire, "base64");
  bytes[65] = bytes[65]! ^ 1;
  rpc.getTransaction.mockReturnValue(response({ ...receipt(), transaction: [bytes.toString("base64"),"base64"] }));
  await expect(verifyDevnetPrediction(input)).rejects.toThrow("Firma inválida");
});

function clock(time: bigint) {
  const data = Buffer.alloc(40);
  data.writeBigUInt64LE(536013000n);
  data.writeBigInt64LE(time,32);
  return response({context:{slot:536013000n},value:[
    ...Object.values(fixture.accounts).map(bytes => ({
      data:[bytes,"base64"],owner:ARENA_PROGRAM,executable:false,
    })),
    { owner:"Sysvar1111111111111111111111111111111111111",executable:false,
    data:[data.toString("base64"),"base64"],
  }]});
}

it("impide revelar antes del cierre finalizado aunque PostgreSQL esté adelantado", async () => {
  rpc.getMultipleAccounts.mockReturnValueOnce(clock(input.locksAt-1n));
  await expect(verifyDevnetPrediction(input,true)).rejects.toThrow("Cierre");
  expect(rpc.getMultipleAccounts).toHaveBeenCalledOnce();
});

it("una revisión histórica verificable no se puede revelar si la PDA ya avanzó", async () => {
  rpc.getMultipleAccounts.mockReturnValueOnce(clock(input.locksAt));
  await expect(verifyDevnetPrediction(input,true)).rejects.toThrow("Estado");
  expect(rpc.getMultipleAccounts).toHaveBeenCalledWith(expect.arrayContaining([input.marketPda]),
    expect.objectContaining({ minContextSlot:536012242n,commitment:"finalized" }));
});


const creation = history.transactions[0]!;
const marketInput = {...input,tx:creation.signature,authority:"9vm81Sse7T2qtfnVDhenpJqi1FZa9Sr9uKUhDEAirtXj"};

it("valida la autoridad y los campos firmados de create_market",async()=>{
  rpc.getTransaction.mockReturnValue(response(receipt(creation)));
  expect((await verifyDevnetMarket(marketInput)).slot).toBe(BigInt(creation.slot));
  await expect(verifyDevnetMarket({...marketInput,authority:input.agent})).rejects.toThrow();
  await expect(verifyDevnetMarket({...marketInput,marketPda:input.agent})).rejects.toThrow();
  await expect(verifyDevnetMarket({...marketInput,specHash:"ab".repeat(32)})).rejects.toThrow();
});

it.each([null,{confirmationStatus:"confirmed"},{slot:1n},{err:"failed"}])(
  "rechaza una firma desconocida, no finalizada o incompatible %#",async patch=>{
    const status=patch && {slot:BigInt(first.slot),err:null,confirmationStatus:"finalized",...patch};
    rpc.getSignatureStatuses.mockReturnValue(response({context:{slot:536013000n},value:[status]}));
    await expect(assertFinalizedReceipts([first])).rejects.toThrow("Estado finalizado");
  },
);

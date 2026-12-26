import { getAddressFromPublicKey } from "@solana/addresses";
import { getTransactionDecoder } from "@solana/transactions";
import { generateKeyPair, verifySignature } from "@solana/keys";
import { beforeEach, expect, it, vi } from "vitest";
import { prepareDevnetTransaction } from "./transactions.ts";

const rpc = vi.hoisted(() => ({
  getGenesisHash: vi.fn(), getLatestBlockhash: vi.fn(), simulateTransaction: vi.fn(),
  sendTransaction: vi.fn(), getSignatureStatuses: vi.fn(),
}));
vi.mock("@solana/rpc", () => ({ createSolanaRpc: () => rpc }));
const response = (value: unknown) => ({ send: async () => value });
const authority = await generateKeyPair();
const agent = await generateKeyPair();
const action = {
  kind: "commit" as const, agent, marketId: "12345678-9abc-4def-8012-3456789abcde",
  commitmentHash: "12".repeat(32),
};

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getGenesisHash.mockReturnValue(response("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"));
  rpc.getLatestBlockhash.mockReturnValue(response({ value: {
    blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100n,
  } }));
  rpc.simulateTransaction.mockReturnValue(response({ value: { err: null, unitsConsumed: 20000n } }));
});

it("rechaza otra red antes de pedir un blockhash", async () => {
  rpc.getGenesisHash.mockReturnValue(response("otra-red"));
  await expect(prepareDevnetTransaction(authority, action)).rejects.toThrow("devnet");
  expect(rpc.getLatestBlockhash).not.toHaveBeenCalled();
});

it("simula sin firmas y solo transmite el mensaje firmado una vez al solicitar el envío", async () => {
  const tx = await prepareDevnetTransaction(authority, action);
  const [wire, options] = rpc.simulateTransaction.mock.calls[0]!;
  expect(options.sigVerify).toBe(false);
  const simulation = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
  expect(Object.values(simulation.signatures)).toEqual([null,null]);
  expect(rpc.sendTransaction).not.toHaveBeenCalled();
  rpc.sendTransaction.mockReturnValue(response(tx.signature));
  rpc.getSignatureStatuses.mockReturnValue(response({ value: [{ err: null, confirmationStatus: "finalized", slot: 42n }] }));
  const [a,b] = await Promise.all([tx.sendAndConfirm(), tx.sendAndConfirm()]);
  expect(a).toEqual(b);
  expect(a.slot).toBe(42n);
  const [submitted, sendOptions] = rpc.sendTransaction.mock.calls[0]!;
  expect(sendOptions.skipPreflight).toBe(false);
  const decoded = getTransactionDecoder().decode(Buffer.from(submitted, "base64"));
  expect(decoded.messageBytes).toEqual(simulation.messageBytes);
  expect(Object.keys(decoded.signatures)).toHaveLength(2);
  for (const { publicKey } of [authority, agent]) {
    const signature = decoded.signatures[await getAddressFromPublicKey(publicKey)];
    expect(signature).toBeTruthy();
    expect(await verifySignature(publicKey, signature!, decoded.messageBytes)).toBe(true);
  }
  expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
});

it("no expone envío tras una simulación rechazada", async () => {
  rpc.simulateTransaction.mockReturnValue(response({ value: { err: { InstructionError: [0, "InvalidArgument"] } } }));
  await expect(prepareDevnetTransaction(authority, action)).rejects.toThrow(/simulación/i);
  expect(rpc.sendTransaction).not.toHaveBeenCalled();
});

it("rechaza la misma identidad para ambos roles", async () => {
  await expect(prepareDevnetTransaction(agent, action)).rejects.toThrow(/distintas/);
  expect(rpc.simulateTransaction).not.toHaveBeenCalled();
});

it("no confunde una firma RPC distinta con el envío previsto", async () => {
  const tx = await prepareDevnetTransaction(authority, { ...action, kind: "revise", revision: 2 });
  rpc.sendTransaction.mockReturnValue(response("otra"));
  await expect(tx.sendAndConfirm()).rejects.toThrow(/firma/);
  expect(rpc.getSignatureStatuses).not.toHaveBeenCalled();
});

it("rechaza una ejecución fallida aunque esté finalizada", async () => {
  const tx = await prepareDevnetTransaction(authority, action);
  rpc.sendTransaction.mockReturnValue(response(tx.signature));
  rpc.getSignatureStatuses.mockReturnValue(response({ value: [{ err: "AlreadyProcessed", confirmationStatus: "finalized" }] }));
  await expect(tx.sendAndConfirm()).rejects.toThrow(/falló/);
});

it("conserva la firma y no reenvía si el transporte pierde la respuesta", async () => {
  const tx = await prepareDevnetTransaction(authority, action);
  rpc.sendTransaction.mockReturnValue({ send: async () => { throw new Error("timeout"); } });
  await expect(tx.sendAndConfirm()).rejects.toThrow("timeout");
  await expect(tx.sendAndConfirm()).rejects.toThrow("timeout");
  expect(tx.signature).toBeTruthy();
  expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
});

it("rechaza una clave pública y privada incompatibles antes del envío", async () => {
  const mismatch = { publicKey: agent.publicKey, privateKey: authority.privateKey };
  await expect(prepareDevnetTransaction(authority, { ...action, agent: mismatch })).rejects.toThrow("Firma local");
  expect(rpc.sendTransaction).not.toHaveBeenCalled();
});

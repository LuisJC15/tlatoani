import { getAddressDecoder, type Address, type ProgramDerivedAddress } from "@solana/addresses";
import { createSolanaRpc } from "@solana/rpc";
import { ARENA_PROGRAM, commitmentForMarket, configPda, marketPda, uuidBytes } from "./addresses.ts";

// Los tamaños incluyen el discriminador de Anchor y el bump final.
const layouts = {
  ArenaConfig: { size: 41, tag: [9, 186, 181, 145, 197, 50, 33, 38] },
  Market: { size: 81, tag: [219, 190, 213, 55, 0, 227, 198, 154] },
  Commitment: { size: 125, tag: [61, 112, 129, 128, 24, 147, 77, 87] },
};
const decoder = getAddressDecoder();

export type AccountReader = (key: Address) => Promise<{
  owner: Address;
  executable: boolean;
  data: Uint8Array;
} | null>;

export function createArenaClient(read: AccountReader) {
  async function load(kind: keyof typeof layouts, [key, bump]: ProgramDerivedAddress) {
    const account = await read(key);
    if (!account) return null;
    if (account.owner !== ARENA_PROGRAM || account.executable) {
      throw new Error(`Cuenta de Arena inválida: ${key}`);
    }
    const data = Buffer.from(account.data);
    const { size, tag } = layouts[kind];
    if (data.length !== size || !data.subarray(0, 8).equals(Buffer.from(tag)) || data.at(-1) !== bump) {
      throw new Error(`Formato o bump de ${kind} inválido: ${key}`);
    }
    return { data, address: key, bump };
  }

  return {
    async getConfig() {
      const config = await load("ArenaConfig", await configPda());
      if (!config) return null;
      const { data, address, bump } = config;
      return { address, bump, authority: decoder.decode(data.subarray(8, 40)) };
    },

    async getMarket(marketId: string) {
      const value = await load("Market", await marketPda(marketId));
      if (!value) return null;
      const { data, address, bump } = value;
      if (!data.subarray(8, 24).equals(uuidBytes(marketId))) throw new Error("Mercado incorrecto");
      return {
        address, bump, marketId: marketId.toLowerCase(),
        locksAt: data.readBigInt64LE(24),
        observeAt: data.readBigInt64LE(32),
        specHash: data.toString("hex", 40, 72),
        createdAt: data.readBigInt64LE(72),
      };
    },

    async getCommitment(marketId: string, agent: Address) {
      const [market] = await marketPda(marketId);
      const value = await load("Commitment", await commitmentForMarket(market, agent));
      if (!value) return null;
      const { data, address, bump } = value;
      if (decoder.decode(data.subarray(8, 40)) !== market || decoder.decode(data.subarray(40, 72)) !== agent) {
        throw new Error("El compromiso pertenece a otro mercado o agente");
      }
      return {
        address, bump, market, agent,
        commitmentHash: data.toString("hex", 72, 104),
        revision: data.readUInt32LE(104),
        firstCommittedAt: data.readBigInt64LE(108),
        lastCommittedAt: data.readBigInt64LE(116),
      };
    },
  };
}

export async function checkedDevnetRpc(endpoint = "https://api.devnet.solana.com") {
  const rpc = createSolanaRpc(endpoint);
  const genesis = await rpc.getGenesisHash().send({ abortSignal: AbortSignal.timeout(15000) });
  if (genesis !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") {
    throw new Error("El RPC no corresponde a Solana devnet");
  }
  return rpc;
}

export async function createDevnetClient(endpoint?: string) {
  return rpcClient(await checkedDevnetRpc(endpoint));
}

export function rpcClient(rpc: Awaited<ReturnType<typeof checkedDevnetRpc>>) {
  return createArenaClient(async key => {
    const { value } = await rpc.getAccountInfo(key, { encoding: "base64", commitment: "finalized" })
      .send({ abortSignal: AbortSignal.timeout(15000) });
    if (!value) return null;
    return { owner: value.owner, executable: value.executable, data: Buffer.from(value.data[0], "base64") };
  });
}

import { address, type Address } from "@solana/addresses";
import { AccountRole as Role, type Instruction } from "@solana/instructions";
import { MarketSchema, type Market } from "@tlatoani/protocol-types";
import { ARENA_PROGRAM, commitmentForMarket, configPda, marketPda, uuidBytes } from "./addresses.ts";

const system = { address: address("11111111111111111111111111111111"), role: Role.READONLY };

export async function createMarketInstruction(authority: Address, input: Market): Promise<Instruction> {
  const market = MarketSchema.parse(input);
  return marketInstructionFields(authority, market.id, BigInt(Date.parse(market.locks_at)/1000),
    BigInt(Date.parse(market.resolution_spec.observe_at)/1000), market.spec_hash);
}

// Campos serializados por Anchor. La verificación no necesita datos editoriales ni season_id.
export async function marketInstructionFields(authority: Address, id: string, locksAt: bigint,
  observeAt: bigint, specHash: string): Promise<Instruction> {
  const [[config], [key]] = await Promise.all([configPda(), marketPda(id)]);
  const times = Buffer.alloc(16);
  times.writeBigInt64LE(locksAt, 0);
  times.writeBigInt64LE(observeAt, 8);
  return {
    programAddress: ARENA_PROGRAM,
    accounts: [
      { address: authority, role: Role.WRITABLE_SIGNER },
      { address: config, role: Role.READONLY },
      { address: key, role: Role.WRITABLE },
      system,
    ],
    data: Buffer.concat([
      Buffer.from([103, 226, 97, 235, 200, 188, 251, 254]),
      uuidBytes(id), times, Buffer.from(specHash, "hex"),
    ]),
  };
}

export interface PredictionInput {
  authority: Address;
  agent: Address;
  marketId: string;
  commitmentHash: string;
}

async function predictionInstruction(
  { authority, agent, marketId, commitmentHash }: PredictionInput,
  revision: number | null,
): Promise<Instruction> {
  if (agent === authority) throw new Error("El agente y la autoridad deben usar claves distintas");
  if (!/^[0-9a-f]{64}$/.test(commitmentHash) || /^0+$/.test(commitmentHash)) {
    throw new Error("Commitment inválido");
  }
  const [[config], [market]] = await Promise.all([configPda(), marketPda(marketId)]);
  const [commitment] = await commitmentForMarket(market, agent);
  const hash = Buffer.from(commitmentHash, "hex");
  const accounts = [
    { address: authority, role: revision === null ? Role.WRITABLE_SIGNER : Role.READONLY_SIGNER },
    { address: agent, role: Role.READONLY_SIGNER },
    { address: config, role: Role.READONLY },
    { address: market, role: Role.READONLY },
    { address: commitment, role: Role.WRITABLE },
  ];
  if (revision === null) {
    return {
      programAddress: ARENA_PROGRAM, accounts: [...accounts, system],
      data: Buffer.concat([Buffer.from([92, 250, 182, 231, 10, 22, 234, 71]), hash]),
    };
  }
  const counter = Buffer.alloc(4);
  counter.writeUInt32LE(revision);
  return {
    programAddress: ARENA_PROGRAM, accounts,
    data: Buffer.concat([Buffer.from([113, 192, 24, 111, 233, 166, 133, 138]), hash, counter]),
  };
}

export function commitPredictionInstruction(input: PredictionInput) {
  return predictionInstruction(input, null);
}

export async function revisePredictionInstruction(input: PredictionInput & { revision: number }) {
  if (!Number.isInteger(input.revision) || input.revision < 2 || input.revision > 0xffff_ffff) {
    throw new Error("Revisión fuera de rango");
  }
  return predictionInstruction(input, input.revision);
}

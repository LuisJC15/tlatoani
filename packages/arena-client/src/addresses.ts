import { address, getAddressEncoder, getProgramDerivedAddress, type Address } from "@solana/addresses";

export const ARENA_PROGRAM = address("8PaMFQ3jFkVAmeB2cddw7TXxjB6oEk5e64A7xw31KCX9");
const encoder = getAddressEncoder();

export function uuidBytes(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("UUID de mercado inválido");
  }
  return Buffer.from(id.replaceAll("-", ""), "hex");
}

export function configPda() {
  return getProgramDerivedAddress({ programAddress: ARENA_PROGRAM, seeds: ["config"] });
}

export async function marketPda(marketId: string) {
  return getProgramDerivedAddress({ programAddress: ARENA_PROGRAM, seeds: ["market", uuidBytes(marketId)] });
}

export function commitmentForMarket(market: Address, agent: Address) {
  return getProgramDerivedAddress({
    programAddress: ARENA_PROGRAM,
    seeds: ["commit", encoder.encode(market), encoder.encode(agent)],
  });
}

export async function commitmentPda(marketId: string, agent: Address) {
  const [market] = await marketPda(marketId);
  return commitmentForMarket(market, agent);
}

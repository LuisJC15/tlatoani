// Parámetros públicos inventados. La semilla se recibe por separado.
export const markets = {
  BTC: "11111111-1111-4111-8111-111111111111",
  ETH: "22222222-2222-4222-8222-222222222222",
  SOL: "33333333-3333-4333-8333-333333333333",
} as const;

export const example = {
  version: 1,
  source: "synthetic",
  profile: "BTC",
  market_id: markets.BTC,
  opens_at: "2026-01-01T10:00:00Z",
  locks_at: "2026-01-01T14:00:00Z",
  starts_at: "2026-01-01T09:00:00Z",
  count: 12,
  step_seconds: 1800,
  delay_seconds: 60,
  initial_price_units: 500,
} as const;

export const cutoff = "2026-01-01T11:01:00Z";

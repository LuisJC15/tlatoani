// Solo datos inventados para verificar el contrato de entrada y salida.
export const snapshot = {
  source: "synthetic",
  market_id: "11111111-1111-4111-8111-111111111111",
  opens_at: "2026-01-01T10:00:00Z",
  as_of: "2026-01-01T10:02:00Z",
  locks_at: "2026-01-01T10:03:00Z",
  observations: [{
    observed_at: "2026-01-01T10:01:00Z",
    available_at: "2026-01-01T10:02:00Z",
    price_units: 123,
    volume_units: 40,
  }],
};

const id = "22222222-2222-4222-8222-222222222222";
export const assignment = {
  agent: { id, status: "active", current_version: 1 },
  version: {
    id: "33333333-3333-4333-8333-333333333333",
    agent_id: id,
    version: 1,
    created_at: snapshot.opens_at,
    config: {
      template: "deterministic_v1",
      model_id: "fixture_constant_v1",
      max_llm_calls_per_prediction: 0,
      tools: [],
      p_yes_bps: 6200,
    },
    config_hash: "666687e921695e74bfee898663283e8634585975eabdc2c9a0470026924319ce",
  },
  revision: 1,
};

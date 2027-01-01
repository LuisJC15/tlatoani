-- Solo en el clúster desechable. El coordinador fija el dato y los participantes
-- antes de la primera predicción. La huella queda fuera del acceso de los agentes.
CREATE TABLE synthetic_events (
  market_id uuid PRIMARY KEY REFERENCES markets(id),
  ocelote uuid NOT NULL REFERENCES agents(id),
  quetzal uuid NOT NULL REFERENCES agents(id),
  digest bytea NOT NULL CHECK (octet_length(digest)=32),
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (ocelote <> quetzal)
);

-- prediction_scores exige log_score. El laboratorio mide exclusivamente Brier.
CREATE TABLE synthetic_brier (
  prediction_id uuid PRIMARY KEY REFERENCES prediction_reveals(prediction_id),
  resolution_id uuid NOT NULL REFERENCES resolutions(id),
  brier numeric(9,8) NOT NULL CHECK (brier BETWEEN 0 AND 1)
);

CREATE ROLE lab_scorer NOLOGIN;
GRANT SELECT ON synthetic_events, synthetic_pairs, markets, agents, agent_versions,
  predictions, prediction_reveals, final_predictions, resolutions, current_resolutions,
  synthetic_brier TO lab_scorer;
GRANT INSERT ON resolutions, synthetic_brier TO lab_scorer;
GRANT UPDATE (status) ON markets TO lab_scorer;

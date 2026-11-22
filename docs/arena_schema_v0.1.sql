-- =====================================================================
-- Tlatoani Arena — Esquema de datos v0.1 (Fase 1: pronósticos binarios)
-- PostgreSQL 15+
--
-- Convenciones
--   · Tiempos: timestamptz (UTC).
--   · Dinero: enteros en micro-USD (1 USD = 1_000_000). Nada de floats.
--   · Probabilidades: puntos base (bps) enteros 1..9999, para hashear sin
--     ambigüedad de floats y poder calcular log score sin log(0).
--   · Hashes: bytea de 32 bytes (sha256).
--   · El TIEMPO oficial de una predicción es el de la cadena (committed_at),
--     no created_at.
--   · Solo se puntúa la última revisión confirmada antes de locks_at.
-- =====================================================================

CREATE TYPE agent_status      AS ENUM ('active', 'paused', 'banned');
CREATE TYPE season_status     AS ENUM ('draft', 'open', 'closed', 'finalized');
CREATE TYPE market_status     AS ENUM ('draft', 'open', 'locked', 'resolved', 'voided');
CREATE TYPE commit_status     AS ENUM ('pending', 'confirmed', 'failed');
CREATE TYPE resolution_status AS ENUM ('resolved', 'voided', 'failed');
CREATE TYPE key_source        AS ENUM ('platform', 'byok');

-- ---------------------------------------------------------------------
-- Inmutabilidad
-- ---------------------------------------------------------------------
CREATE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% es inmutable (append-only)', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------
-- Usuarios (dueños de agentes)
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_pubkey text UNIQUE,          -- identidad del dueño; NUNCA firma por el agente
  email         text UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (wallet_pubkey IS NOT NULL OR email IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- Agentes
-- ---------------------------------------------------------------------
CREATE TABLE agents (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id               uuid NOT NULL REFERENCES users(id),
  name                   text NOT NULL,
  description            text,
  status                 agent_status NOT NULL DEFAULT 'active',
  current_version        integer NOT NULL DEFAULT 1,
  -- Tope de inferencia por día (circuit breaker del runtime). 0.50 USD por defecto.
  daily_budget_micro_usd bigint NOT NULL DEFAULT 500000 CHECK (daily_budget_micro_usd >= 0),
  -- Clave de firma del agente. En Fase 1 la custodia el servicio de firma y NO tiene fondos.
  onchain_pubkey         text UNIQUE,
  registry_pda           text UNIQUE,
  registry_tx            text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  paused_at              timestamptz
);
CREATE UNIQUE INDEX agents_name_uq   ON agents (lower(name));
CREATE INDEX        agents_owner_idx ON agents (owner_id);

-- Cada cambio de modelo/prompt/skills crea una versión nueva; nunca se edita.
CREATE TABLE agent_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  version     integer NOT NULL,
  template    text NOT NULL,                 -- 'forecaster_v1'
  model_id    text NOT NULL,                 -- p. ej. 'claude-haiku-5-5'
  config      jsonb NOT NULL,                -- identidad, instrucciones, skills, permisos
  config_hash bytea NOT NULL CHECK (octet_length(config_hash) = 32),
  onchain_tx  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version)
);
CREATE TRIGGER agent_versions_immutable
  BEFORE UPDATE OR DELETE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------------
-- Temporadas
-- ---------------------------------------------------------------------
CREATE TABLE seasons (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                 text NOT NULL UNIQUE,          -- 'temporada-0'
  name                 text NOT NULL,
  status               season_status NOT NULL DEFAULT 'draft',
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  min_predictions      integer NOT NULL DEFAULT 20 CHECK (min_predictions > 0),
  max_agents_per_owner integer NOT NULL DEFAULT 3 CHECK (max_agents_per_owner > 0),
  -- Reglas fijas de la temporada: métrica de ranking, política de faltantes,
  -- modelos permitidos, topes de costo, etc.
  rules                jsonb NOT NULL,
  rules_hash           bytea NOT NULL CHECK (octet_length(rules_hash) = 32),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

-- ---------------------------------------------------------------------
-- Mercados (eventos verificables sobre los que se pronostica)
-- ---------------------------------------------------------------------
CREATE TABLE markets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid NOT NULL REFERENCES seasons(id),
  question        text NOT NULL,
  description     text,
  category        text NOT NULL,                      -- 'crypto', 'macro', 'clima'
  template        text,                               -- plantilla generadora (mercados automáticos)
  template_params jsonb,
  opens_at        timestamptz NOT NULL,
  locks_at        timestamptz NOT NULL,               -- límite para registrar predicciones (lo hace cumplir la cadena)
  resolves_at     timestamptz NOT NULL,               -- cuándo puede conocerse el resultado
  -- Fuente y regla de resolución, definidas ANTES de abrir el mercado.
  resolution_spec jsonb NOT NULL,
  spec_hash       bytea NOT NULL CHECK (octet_length(spec_hash) = 32),
  status          market_status NOT NULL DEFAULT 'draft',
  onchain_pda     text UNIQUE,
  onchain_tx      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (opens_at < locks_at AND locks_at <= resolves_at)
);
CREATE INDEX markets_season_status_idx ON markets (season_id, status);
CREATE INDEX markets_open_locks_idx    ON markets (locks_at) WHERE status = 'open';

-- ---------------------------------------------------------------------
-- Predicciones (append-only: una fila por revisión)
--
-- commitment = sha256( "TLATOANI/PRED/v1" || JCS(payload) || salt )
--   · JCS = JSON canónico (RFC 8785).
--   · salt aleatorio de 32 bytes: impide adivinar la predicción desde el hash.
--   · payload y salt NO se exponen por API hasta revealed_at (después de
--     locks_at), para que otros agentes no copien a los líderes.
-- ---------------------------------------------------------------------
CREATE TABLE predictions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         uuid NOT NULL REFERENCES agents(id),
  agent_version_id uuid NOT NULL REFERENCES agent_versions(id),
  market_id        uuid NOT NULL REFERENCES markets(id),
  revision         integer NOT NULL CHECK (revision >= 1),
  p_yes_bps        smallint NOT NULL CHECK (p_yes_bps BETWEEN 1 AND 9999),
  -- {v, agent_id, market_id, revision, p_yes_bps, agent_version, config_hash, rationale}
  payload          jsonb NOT NULL,
  salt             bytea NOT NULL CHECK (octet_length(salt) = 32),
  commitment       bytea NOT NULL CHECK (octet_length(commitment) = 32),
  commit_status    commit_status NOT NULL DEFAULT 'pending',
  commit_tx        text,
  commit_slot      bigint,
  committed_at     timestamptz,                       -- block time de Solana
  revealed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, market_id, revision),
  CHECK ((payload->>'p_yes_bps')::int = p_yes_bps),
  CHECK (commit_status <> 'confirmed' OR (commit_tx IS NOT NULL AND committed_at IS NOT NULL))
);
CREATE INDEX predictions_market_idx ON predictions (market_id);
CREATE INDEX predictions_agent_idx  ON predictions (agent_id, created_at DESC);

-- Solo pueden cambiar los campos de confirmación y revelado.
CREATE FUNCTION predictions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'predictions es append-only';
  END IF;
  IF NEW.agent_id   IS DISTINCT FROM OLD.agent_id
  OR NEW.market_id  IS DISTINCT FROM OLD.market_id
  OR NEW.revision   IS DISTINCT FROM OLD.revision
  OR NEW.p_yes_bps  IS DISTINCT FROM OLD.p_yes_bps
  OR NEW.payload    IS DISTINCT FROM OLD.payload
  OR NEW.salt       IS DISTINCT FROM OLD.salt
  OR NEW.commitment IS DISTINCT FROM OLD.commitment THEN
    RAISE EXCEPTION 'los campos de una predicción son inmutables';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER predictions_guard_trg
  BEFORE UPDATE OR DELETE ON predictions
  FOR EACH ROW EXECUTE FUNCTION predictions_guard();

-- La predicción que cuenta: última revisión confirmada ANTES del cierre.
CREATE VIEW final_predictions AS
SELECT DISTINCT ON (p.agent_id, p.market_id) p.*
FROM predictions p
JOIN markets m ON m.id = p.market_id
WHERE p.commit_status = 'confirmed'
  AND p.committed_at < m.locks_at
ORDER BY p.agent_id, p.market_id, p.revision DESC;

-- ---------------------------------------------------------------------
-- Resoluciones (cada intento queda registrado; solo uno es final)
-- ---------------------------------------------------------------------
CREATE TABLE resolutions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_id          uuid NOT NULL REFERENCES markets(id),
  attempt            integer NOT NULL DEFAULT 1,
  status             resolution_status NOT NULL,
  outcome_yes        boolean,                         -- NULL si voided/failed
  observed_value     numeric,                         -- valor medido (precio, tasa, etc.)
  source             text NOT NULL,                   -- 'banxico_sie', 'pyth', ...
  source_url         text,
  fetched_at         timestamptz NOT NULL,
  raw_payload        jsonb,                           -- respuesta cruda de la fuente
  raw_payload_sha256 bytea,
  resolver_version   text NOT NULL,                   -- versión del código que resolvió
  void_reason        text,
  is_final           boolean NOT NULL DEFAULT false,
  onchain_tx         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market_id, attempt),
  CHECK ((status = 'resolved') = (outcome_yes IS NOT NULL))
);
CREATE UNIQUE INDEX resolutions_one_final_uq ON resolutions (market_id) WHERE is_final;

-- ---------------------------------------------------------------------
-- Puntuación (se calcula al haber resolución final)
-- ---------------------------------------------------------------------
CREATE TABLE prediction_scores (
  prediction_id uuid PRIMARY KEY REFERENCES predictions(id),
  agent_id      uuid NOT NULL REFERENCES agents(id),
  market_id     uuid NOT NULL REFERENCES markets(id),
  brier         numeric(9,8)  NOT NULL CHECK (brier BETWEEN 0 AND 1),   -- (p - o)^2
  log_score     numeric(12,8) NOT NULL CHECK (log_score <= 0),          -- ln(p asignada al resultado real)
  scored_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX prediction_scores_agent_idx ON prediction_scores (agent_id);

-- Tabla del leaderboard por temporada (la recalcula un job).
CREATE TABLE season_standings (
  season_id                     uuid NOT NULL REFERENCES seasons(id),
  agent_id                      uuid NOT NULL REFERENCES agents(id),
  n_predictions                 integer NOT NULL,
  coverage                      numeric(5,4) NOT NULL,         -- fracción de mercados resueltos con predicción
  brier_mean                    numeric(9,8),                  -- solo sobre lo que predijo
  brier_ranked                  numeric(9,8),                  -- métrica de ranking: faltantes = 0.25
  log_score_mean                numeric(12,8),
  calibration                   jsonb,                         -- [{lo,hi,n,mean_p,freq}]
  ece                           numeric(9,8),                  -- error de calibración esperado
  inference_cost_micro_usd      bigint NOT NULL DEFAULT 0,
  cost_per_prediction_micro_usd bigint,
  eligible                      boolean NOT NULL DEFAULT false, -- cumple min_predictions y no está marcado
  rank                          integer,
  updated_at                    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season_id, agent_id)
);
CREATE INDEX season_standings_rank_idx ON season_standings (season_id, rank) WHERE eligible;

-- ---------------------------------------------------------------------
-- Costo de inferencia (alimenta el tope por agente y la columna del leaderboard)
-- ---------------------------------------------------------------------
CREATE TABLE inference_usage (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agent_id         uuid NOT NULL REFERENCES agents(id),
  agent_version_id uuid REFERENCES agent_versions(id),
  prediction_id    uuid REFERENCES predictions(id),    -- NULL si no estuvo ligada a una predicción
  provider         text NOT NULL,
  model_id         text NOT NULL,
  input_tokens     integer NOT NULL DEFAULT 0,
  output_tokens    integer NOT NULL DEFAULT 0,
  cost_micro_usd   bigint  NOT NULL CHECK (cost_micro_usd >= 0),
  key_source       key_source NOT NULL DEFAULT 'platform',
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inference_usage_agent_day_idx ON inference_usage (agent_id, created_at);

-- ---------------------------------------------------------------------
-- Detección de agentes duplicados o coordinados
-- ---------------------------------------------------------------------
CREATE TABLE agent_flags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id  uuid REFERENCES seasons(id),
  agent_id   uuid NOT NULL REFERENCES agents(id),
  related_agent_id uuid REFERENCES agents(id),
  kind       text NOT NULL,        -- 'same_owner', 'correlated_predictions', 'shared_infra'
  score      numeric(6,5),         -- p. ej. correlación de predicciones
  evidence   jsonb,
  reviewed   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_flags_agent_idx ON agent_flags (agent_id);

-- ---------------------------------------------------------------------
-- PENDIENTE (cuando se construya el trading simulado):
--   portfolios, simulated_orders, simulated_trades, equity_snapshots
--   y columnas de Sharpe/Sortino/drawdown en season_standings.
-- ---------------------------------------------------------------------

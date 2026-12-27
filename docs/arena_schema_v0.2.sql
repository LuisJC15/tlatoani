-- =====================================================================
-- CAMBIOS RESPECTO A v0.1 (ver docs/correcciones_esquema_v0.2.md)
--   1. Secretos fuera de `predictions`: prediction_secrets (cifrado) y
--      prediction_reveals (después del cierre, con el commitment VERIFICADO).
--   2. predictions: máquina de estados del commit; el contenido es inmutable.
--   3. resolutions: append-only; sin is_final; correcciones explícitas.
--   4. markets: observe_at es columna real y debe coincidir con la especificación.
--   5. agent_versions: template y model_id se derivan de config.
--   6. markets y seasons quedan congelados al abrir; onchain_* se fijan una vez.
--   7. TRUNCATE bloqueado y roles de mínimo privilegio.
-- =====================================================================
-- =====================================================================
-- Tlatoani Arena — Esquema de datos v0.2 (Fase 1: pronósticos binarios)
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

-- ---------------------------------------------------------------------
-- Utilidades de inmutabilidad
-- ---------------------------------------------------------------------
CREATE FUNCTION forbid_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE no permitido en %', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

-- Fila inmutable, salvo una columna (TG_ARGV[0]) que puede fijarse UNA vez
-- (NULL -> valor). Los argumentos siguientes son columnas GENERADAS, que en un
-- trigger BEFORE aún no están calculadas y deben ignorarse en la comparación.
-- Se compara con to_jsonb, así cualquier columna futura queda protegida sin
-- tocar el trigger.
CREATE FUNCTION append_only_except() RETURNS trigger AS $$
DECLARE
  col     text   := TG_ARGV[0];
  ignorar text[] := ARRAY[TG_ARGV[0]];
  i       integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% es append-only', TG_TABLE_NAME;
  END IF;
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    ignorar := ignorar || TG_ARGV[i];
  END LOOP;
  IF (to_jsonb(NEW) - ignorar) IS DISTINCT FROM (to_jsonb(OLD) - ignorar) THEN
    RAISE EXCEPTION '% es inmutable salvo la columna %', TG_TABLE_NAME, col;
  END IF;
  IF (to_jsonb(OLD) ->> col) IS NOT NULL
     AND (to_jsonb(NEW) ->> col) IS DISTINCT FROM (to_jsonb(OLD) ->> col) THEN
    RAISE EXCEPTION '%.% ya fue fijada y no puede cambiar', TG_TABLE_NAME, col;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------
-- Versiones de agente
-- template y model_id se DERIVAN de config: no pueden diferir.
-- ---------------------------------------------------------------------
CREATE TABLE agent_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  version     integer NOT NULL,
  config      jsonb NOT NULL,
  template    text GENERATED ALWAYS AS (config->>'template') STORED,
  model_id    text GENERATED ALWAYS AS (config->>'model_id') STORED,
  config_hash bytea NOT NULL CHECK (octet_length(config_hash) = 32),
  onchain_tx  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version),
  CHECK (jsonb_typeof(config->'template') IS NOT DISTINCT FROM 'string'
     AND jsonb_typeof(config->'model_id') IS NOT DISTINCT FROM 'string')
);
CREATE TRIGGER agent_versions_guard
  BEFORE UPDATE OR DELETE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION append_only_except('onchain_tx', 'template', 'model_id');
CREATE TRIGGER agent_versions_no_truncate
  BEFORE TRUNCATE ON agent_versions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();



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


CREATE FUNCTION seasons_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'solo se pueden borrar temporadas en borrador';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft'
     AND (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'una temporada que ya abrió es inmutable (solo cambia su estado)';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status::text, NEW.status::text) NOT IN
         (('draft','open'), ('open','closed'), ('closed','finalized')) THEN
    RAISE EXCEPTION 'transición de temporada no permitida: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER seasons_guard_trg
  BEFORE UPDATE OR DELETE ON seasons
  FOR EACH ROW EXECUTE FUNCTION seasons_guard();
CREATE TRIGGER seasons_no_truncate
  BEFORE TRUNCATE ON seasons
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- ---------------------------------------------------------------------
-- Mercados
-- observe_at es una columna real (NOT NULL) y debe coincidir con la
-- especificación de resolución, cuyo hash se registra en la cadena.
-- ---------------------------------------------------------------------
CREATE TABLE markets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid NOT NULL REFERENCES seasons(id),
  question        text NOT NULL,
  description     text,
  category        text NOT NULL,
  template        text,
  template_params jsonb,
  opens_at        timestamptz NOT NULL,
  locks_at        timestamptz NOT NULL,
  observe_at      timestamptz NOT NULL,
  resolves_at     timestamptz NOT NULL,
  resolution_spec jsonb NOT NULL,
  spec_hash       bytea NOT NULL CHECK (octet_length(spec_hash) = 32),
  status          market_status NOT NULL DEFAULT 'draft',
  onchain_pda     text UNIQUE,
  onchain_tx      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (opens_at < locks_at AND locks_at <= observe_at AND observe_at <= resolves_at),
  CHECK (observe_at IS NOT DISTINCT FROM (resolution_spec->>'observe_at')::timestamptz),
  -- Un mercado no abre si la cadena no conoce su cierre.
  CHECK (status = 'draft' OR onchain_pda IS NOT NULL)
);
CREATE INDEX markets_season_status_idx ON markets (season_id, status);
CREATE INDEX markets_open_locks_idx    ON markets (locks_at) WHERE status = 'open';

CREATE FUNCTION markets_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'solo se pueden borrar mercados en borrador';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft'
     AND (to_jsonb(NEW) - 'status' - 'onchain_pda' - 'onchain_tx')
         IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'onchain_pda' - 'onchain_tx') THEN
    RAISE EXCEPTION 'un mercado que ya abrió es inmutable (solo cambia su estado y datos on-chain)';
  END IF;
  IF OLD.onchain_pda IS NOT NULL AND NEW.onchain_pda IS DISTINCT FROM OLD.onchain_pda THEN
    RAISE EXCEPTION 'onchain_pda ya fue fijada';
  END IF;
  IF OLD.onchain_tx IS NOT NULL AND NEW.onchain_tx IS DISTINCT FROM OLD.onchain_tx THEN
    RAISE EXCEPTION 'onchain_tx ya fue fijada';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status::text, NEW.status::text) NOT IN
         (('draft','open'), ('draft','voided'), ('open','locked'), ('open','voided'),
          ('locked','resolved'), ('locked','voided')) THEN
    RAISE EXCEPTION 'transición de mercado no permitida: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER markets_guard_trg
  BEFORE UPDATE OR DELETE ON markets
  FOR EACH ROW EXECUTE FUNCTION markets_guard();
CREATE TRIGGER markets_no_truncate
  BEFORE TRUNCATE ON markets
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();


-- ---------------------------------------------------------------------
-- Predicciones: SOLO metadatos y compromiso. Nada secreto vive aquí.
-- commitment = sha256( "TLATOANI/PRED/v1" || JSON canónico || sal )
-- ---------------------------------------------------------------------
CREATE TABLE predictions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         uuid NOT NULL REFERENCES agents(id),
  agent_version_id uuid NOT NULL REFERENCES agent_versions(id),
  market_id        uuid NOT NULL REFERENCES markets(id),
  revision         integer NOT NULL CHECK (revision >= 1),
  commitment       bytea NOT NULL CHECK (octet_length(commitment) = 32),
  commit_status    commit_status NOT NULL DEFAULT 'pending',
  commit_tx        text,            -- firma de la tx; puede guardarse al enviarla
  commit_slot      bigint,
  committed_at     timestamptz,     -- block time de Solana
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (commit_status <> 'confirmed'
         OR (commit_tx IS NOT NULL AND commit_slot IS NOT NULL AND committed_at IS NOT NULL)),
  CHECK (commit_status = 'confirmed' OR (commit_slot IS NULL AND committed_at IS NULL))
);
-- Cada intento conserva su id y sus secretos. Un fallo definitivo libera la
-- revisión, pero solo puede existir un intento activo incluso con inserciones concurrentes.
CREATE UNIQUE INDEX predictions_active_revision_idx
  ON predictions(agent_id, market_id, revision) WHERE commit_status <> 'failed';
CREATE INDEX predictions_market_idx ON predictions (market_id);
CREATE INDEX predictions_agent_idx  ON predictions (agent_id, created_at DESC);

-- Al insertar: agente activo, versión vigente del agente, mercado abierto y
-- dentro de plazo, revisión consecutiva y commit todavía pendiente.
CREATE FUNCTION predictions_before_insert() RETURNS trigger AS $$
DECLARE
  a  agents%ROWTYPE;
  av agent_versions%ROWTYPE;
  m  markets%ROWTYPE;
  prev integer;
BEGIN
  SELECT * INTO STRICT a  FROM agents         WHERE id = NEW.agent_id;
  SELECT * INTO STRICT av FROM agent_versions WHERE id = NEW.agent_version_id;
  SELECT * INTO STRICT m  FROM markets        WHERE id = NEW.market_id;

  IF a.status <> 'active' THEN
    RAISE EXCEPTION 'el agente no está activo';
  END IF;
  IF av.agent_id <> NEW.agent_id OR av.version <> a.current_version THEN
    RAISE EXCEPTION 'la versión no es la vigente de este agente';
  END IF;
  IF m.status <> 'open' OR now() < m.opens_at OR now() >= m.locks_at THEN
    RAISE EXCEPTION 'el mercado no admite predicciones en este momento';
  END IF;
  IF NEW.commit_status <> 'pending' THEN
    RAISE EXCEPTION 'una predicción nace con commit pendiente';
  END IF;

  SELECT COALESCE(max(revision), 0) INTO prev
  FROM predictions WHERE agent_id = NEW.agent_id AND market_id = NEW.market_id
    AND commit_status = 'confirmed';
  IF NEW.revision <> prev + 1 THEN
    RAISE EXCEPTION 'la revisión debe ser consecutiva (esperada %)', prev + 1;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER predictions_before_insert_trg
  BEFORE INSERT ON predictions
  FOR EACH ROW EXECUTE FUNCTION predictions_before_insert();

-- Máquina de estados del commit:
--   pending --(fijar firma una vez)--> pending
--   pending --> confirmed (tx + slot + fecha)   |   pending --> failed
--   confirmed y failed son terminales.
CREATE FUNCTION predictions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'predictions es append-only';
  END IF;

  IF (to_jsonb(NEW) - 'commit_status' - 'commit_tx' - 'commit_slot' - 'committed_at')
     IS DISTINCT FROM
     (to_jsonb(OLD) - 'commit_status' - 'commit_tx' - 'commit_slot' - 'committed_at') THEN
    RAISE EXCEPTION 'el contenido de una predicción es inmutable';
  END IF;

  IF OLD.commit_status <> 'pending' THEN
    IF NEW.commit_status IS DISTINCT FROM OLD.commit_status
       OR NEW.commit_tx IS DISTINCT FROM OLD.commit_tx
       OR NEW.commit_slot IS DISTINCT FROM OLD.commit_slot
       OR NEW.committed_at IS DISTINCT FROM OLD.committed_at THEN
      RAISE EXCEPTION 'los datos de confirmación son inmutables';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.commit_tx IS NOT NULL AND NEW.commit_tx IS DISTINCT FROM OLD.commit_tx THEN
    RAISE EXCEPTION 'la firma de la transacción ya fue registrada';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER predictions_guard_trg
  BEFORE UPDATE OR DELETE ON predictions
  FOR EACH ROW EXECUTE FUNCTION predictions_guard();
CREATE TRIGGER predictions_no_truncate
  BEFORE TRUNCATE ON predictions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- ---------------------------------------------------------------------
-- Secretos: payload y sal CIFRADOS (AES-256-GCM, en la aplicación).
-- sealed v1 = 01 || clave AES envuelta RSA-OAEP(384) || nonce(12) || cifrado || tag(16).
-- La clave privada no vive en
-- la base de datos; key_id permite rotarla.
-- ---------------------------------------------------------------------
CREATE TABLE prediction_secrets (
  prediction_id uuid PRIMARY KEY REFERENCES predictions(id),
  key_id        text NOT NULL,
  sealed        bytea NOT NULL CHECK (octet_length(sealed) >= 29),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER prediction_secrets_immutable
  BEFORE UPDATE OR DELETE ON prediction_secrets
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER prediction_secrets_no_truncate
  BEFORE TRUNCATE ON prediction_secrets
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- ---------------------------------------------------------------------
-- Reveal: aparece solo después del cierre. PostgreSQL VERIFICA el commitment
-- con los bytes exactos que se hashearon (payload_canonical).
-- ---------------------------------------------------------------------
CREATE TABLE prediction_reveals (
  prediction_id     uuid PRIMARY KEY REFERENCES predictions(id),
  payload_canonical text  NOT NULL,
  payload           jsonb NOT NULL,
  salt              bytea NOT NULL CHECK (octet_length(salt) = 32),
  p_yes_bps         smallint GENERATED ALWAYS AS ((payload->>'p_yes_bps')::smallint) STORED
                    NOT NULL CHECK (p_yes_bps BETWEEN 1 AND 9999),
  revealed_at       timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION prediction_reveals_validate() RETURNS trigger AS $$
DECLARE
  p  predictions%ROWTYPE;
  m  markets%ROWTYPE;
  av agent_versions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT p  FROM predictions    WHERE id = NEW.prediction_id;
  SELECT * INTO STRICT m  FROM markets        WHERE id = p.market_id;
  SELECT * INTO STRICT av FROM agent_versions WHERE id = p.agent_version_id;

  IF p.commit_status <> 'confirmed' THEN
    RAISE EXCEPTION 'solo se puede revelar un commit confirmado';
  END IF;
  IF now() < m.locks_at THEN
    RAISE EXCEPTION 'no se puede revelar antes del cierre del mercado';
  END IF;
  IF p.committed_at < m.opens_at OR p.committed_at >= m.locks_at OR EXISTS (
    SELECT 1 FROM predictions newer
      WHERE newer.agent_id = p.agent_id AND newer.market_id = p.market_id
        AND newer.revision > p.revision AND newer.commit_status <> 'failed'
  ) THEN
    RAISE EXCEPTION 'revisión obsoleta o pendiente de conciliación';
  END IF;
  IF NEW.payload IS DISTINCT FROM NEW.payload_canonical::jsonb THEN
    RAISE EXCEPTION 'payload y payload_canonical no coinciden';
  END IF;
  IF NOT (NEW.payload ?& ARRAY['v','agent_id','market_id','revision','p_yes_bps',
                               'agent_version','config_hash','rationale'])
     OR (SELECT count(*) FROM jsonb_object_keys(NEW.payload)) <> 8 THEN
    RAISE EXCEPTION 'el payload debe tener exactamente las 8 claves esperadas';
  END IF;
  IF jsonb_typeof(NEW.payload->'v') <> 'number'
  OR jsonb_typeof(NEW.payload->'agent_id') <> 'string'
  OR jsonb_typeof(NEW.payload->'market_id') <> 'string'
  OR jsonb_typeof(NEW.payload->'revision') <> 'number'
  OR jsonb_typeof(NEW.payload->'p_yes_bps') <> 'number'
  OR jsonb_typeof(NEW.payload->'agent_version') <> 'number'
  OR jsonb_typeof(NEW.payload->'config_hash') <> 'string'
  OR jsonb_typeof(NEW.payload->'rationale') <> 'string'
  OR (NEW.payload->>'p_yes_bps') !~ '^[0-9]+$'
  OR char_length(NEW.payload->>'rationale') > 2000 THEN
    RAISE EXCEPTION 'el payload contiene tipos o valores inválidos';
  END IF;
  IF NEW.payload->>'v'             IS DISTINCT FROM '1'
  OR NEW.payload->>'agent_id'      IS DISTINCT FROM p.agent_id::text
  OR NEW.payload->>'market_id'     IS DISTINCT FROM p.market_id::text
  OR NEW.payload->>'revision'      IS DISTINCT FROM p.revision::text
  OR NEW.payload->>'agent_version' IS DISTINCT FROM av.version::text
  OR NEW.payload->>'config_hash'   IS DISTINCT FROM encode(av.config_hash, 'hex') THEN
    RAISE EXCEPTION 'el payload no coincide con la predicción comprometida';
  END IF;
  IF sha256(convert_to('TLATOANI/PRED/v1' || NEW.payload_canonical, 'UTF8') || NEW.salt)
     IS DISTINCT FROM p.commitment THEN
    RAISE EXCEPTION 'el hash del payload revelado no coincide con el commitment';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER prediction_reveals_validate_trg
  BEFORE INSERT ON prediction_reveals
  FOR EACH ROW EXECUTE FUNCTION prediction_reveals_validate();
CREATE TRIGGER prediction_reveals_immutable
  BEFORE UPDATE OR DELETE ON prediction_reveals
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER prediction_reveals_no_truncate
  BEFORE TRUNCATE ON prediction_reveals
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- La predicción que cuenta: la última revisión confirmada ANTES del cierre
-- (se elige primero y luego se une el reveal, para no caer en una revisión
-- anterior si la última aún no se reveló). reveal NULL = pendiente de revelar.
CREATE VIEW final_predictions AS
SELECT fp.*, r.p_yes_bps, r.revealed_at
FROM (
  SELECT DISTINCT ON (p.agent_id, p.market_id) p.*
  FROM predictions p
  JOIN markets m ON m.id = p.market_id
  WHERE p.commit_status = 'confirmed'
    AND p.committed_at < m.locks_at
  ORDER BY p.agent_id, p.market_id, p.revision DESC
) fp
LEFT JOIN prediction_reveals r ON r.prediction_id = fp.id;


-- ---------------------------------------------------------------------
-- Resoluciones: append-only. "Final" no es una marca: la vigente es el
-- último intento válido; una corrección es un intento nuevo que declara
-- qué intento corrige y por qué.
-- ---------------------------------------------------------------------
CREATE TABLE resolutions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_id          uuid NOT NULL REFERENCES markets(id),
  attempt            integer NOT NULL CHECK (attempt >= 1),
  status             resolution_status NOT NULL,
  outcome_yes        boolean,
  observed_value     numeric,
  source             text NOT NULL,
  source_url         text,
  fetched_at         timestamptz NOT NULL,
  raw_payload        jsonb,
  raw_payload_sha256 bytea CHECK (raw_payload_sha256 IS NULL OR octet_length(raw_payload_sha256) = 32),
  resolver_version   text NOT NULL,
  void_reason        text,
  supersedes_attempt integer,
  correction_reason  text,
  onchain_tx         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market_id, attempt),
  CHECK ((status = 'resolved') = (outcome_yes IS NOT NULL)),
  CHECK (status <> 'resolved' OR observed_value IS NOT NULL),
  CHECK (status <> 'voided' OR void_reason IS NOT NULL),
  CHECK (status <> 'failed' OR supersedes_attempt IS NULL),
  CHECK ((supersedes_attempt IS NULL) = (correction_reason IS NULL)),
  CHECK (supersedes_attempt IS NULL OR supersedes_attempt < attempt)
);

CREATE FUNCTION resolutions_before_insert() RETURNS trigger AS $$
DECLARE
  m          markets%ROWTYPE;
  prev       integer;
  prev_valid integer;
BEGIN
  SELECT * INTO STRICT m FROM markets WHERE id = NEW.market_id;

  IF NEW.fetched_at < m.observe_at THEN
    RAISE EXCEPTION 'el dato se consultó antes del momento observado';
  END IF;

  SELECT COALESCE(max(attempt), 0) INTO prev FROM resolutions WHERE market_id = NEW.market_id;
  IF NEW.attempt <> prev + 1 THEN
    RAISE EXCEPTION 'el intento debe ser consecutivo (esperado %)', prev + 1;
  END IF;

  SELECT max(attempt) INTO prev_valid
  FROM resolutions WHERE market_id = NEW.market_id AND status IN ('resolved', 'voided');

  IF NEW.status IN ('resolved', 'voided') THEN
    IF prev_valid IS NOT NULL AND NEW.supersedes_attempt IS DISTINCT FROM prev_valid THEN
      RAISE EXCEPTION 'una nueva resolución debe declarar que corrige el intento vigente (%)', prev_valid;
    END IF;
    IF prev_valid IS NULL AND NEW.supersedes_attempt IS NOT NULL THEN
      RAISE EXCEPTION 'no hay ninguna resolución que corregir';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER resolutions_before_insert_trg
  BEFORE INSERT ON resolutions
  FOR EACH ROW EXECUTE FUNCTION resolutions_before_insert();
CREATE TRIGGER resolutions_guard_trg
  BEFORE UPDATE OR DELETE ON resolutions
  FOR EACH ROW EXECUTE FUNCTION append_only_except('onchain_tx');
CREATE TRIGGER resolutions_no_truncate
  BEFORE TRUNCATE ON resolutions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

CREATE VIEW current_resolutions AS
SELECT DISTINCT ON (market_id) *
FROM resolutions
WHERE status IN ('resolved', 'voided')
ORDER BY market_id, attempt DESC;

-- ---------------------------------------------------------------------
-- Puntuación: guarda de qué resolución salió, para recalcular si se corrige.
-- ---------------------------------------------------------------------
CREATE TABLE prediction_scores (
  prediction_id uuid PRIMARY KEY REFERENCES predictions(id),
  resolution_id uuid NOT NULL REFERENCES resolutions(id),
  agent_id      uuid NOT NULL REFERENCES agents(id),
  market_id     uuid NOT NULL REFERENCES markets(id),
  brier         numeric(9,8)  NOT NULL CHECK (brier BETWEEN 0 AND 1),
  log_score     numeric(12,8) NOT NULL CHECK (log_score <= 0),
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


-- ---------------------------------------------------------------------
-- Roles y permisos. Los triggers NO protegen contra quien es dueño de las
-- tablas (puede ejecutar ALTER TABLE ... DISABLE TRIGGER). Por eso la
-- aplicación NUNCA se conecta como dueño: usa estos roles de mínimo privilegio.
-- ---------------------------------------------------------------------
CREATE ROLE arena_app      NOLOGIN;  -- API: crea agentes y predicciones
CREATE ROLE arena_curator  NOLOGIN;  -- equipo de producto: administra temporadas y mercados
CREATE ROLE arena_chain    NOLOGIN;  -- verificador de cadena: confirma commits
CREATE ROLE arena_revealer NOLOGIN;  -- job de reveal: lee secretos, crea reveals
CREATE ROLE arena_resolver NOLOGIN;  -- jobs de resolución y puntuación
CREATE ROLE arena_reader   NOLOGIN;  -- soporte y analítica: sin acceso a secretos

-- Lectura de todo, excepto prediction_secrets.
GRANT SELECT ON users, agents, agent_versions, seasons, markets, predictions,
  prediction_reveals, resolutions, prediction_scores, season_standings,
  inference_usage, agent_flags, final_predictions, current_resolutions
  TO arena_app, arena_curator, arena_chain, arena_revealer, arena_resolver, arena_reader;

-- API: solo inserta; de predictions solo puede escribir la firma de la tx.
GRANT INSERT ON users, agents, agent_versions, predictions, prediction_secrets, inference_usage
  TO arena_app;
GRANT UPDATE (current_version, status, paused_at) ON agents TO arena_app;
GRANT UPDATE (commit_tx) ON predictions TO arena_app;
GRANT UPDATE (onchain_tx) ON agent_versions TO arena_chain;

-- Curación de temporadas y mercados. Los triggers congelan datos tras abrir.
GRANT INSERT ON seasons, markets TO arena_curator;
GRANT UPDATE (slug, name, status, starts_at, ends_at, min_predictions,
              max_agents_per_owner, rules, rules_hash) ON seasons TO arena_curator;
GRANT UPDATE (season_id, question, description, category, template, template_params,
              opens_at, locks_at, observe_at, resolves_at, resolution_spec, spec_hash)
  ON markets TO arena_curator;
-- Separación de funciones: curación NO puede abrir un mercado ni fijar sus datos
-- on-chain. Abrirlo (status, onchain_pda, onchain_tx) es del verificador de cadena,
-- que lo hace solo después de comprobar que el mercado existe en Solana.
GRANT UPDATE (status, onchain_pda, onchain_tx) ON markets TO arena_chain;

-- Reveal: único rol que lee secretos.
GRANT SELECT ON prediction_secrets TO arena_revealer;
GRANT INSERT ON prediction_reveals TO arena_revealer;

-- Resolución y puntuación.
GRANT INSERT ON resolutions TO arena_resolver;
GRANT UPDATE (onchain_tx) ON resolutions TO arena_resolver;
GRANT INSERT, UPDATE ON prediction_scores, season_standings TO arena_resolver;

-- Confirmar un commit solo es posible a través de esta función. El verificador
-- de cadena debe comprobar la transacción en Solana ANTES de llamarla: la base
-- de datos no puede verificar la cadena por sí sola.
CREATE FUNCTION confirm_prediction(p_id uuid, p_tx text, p_slot bigint, p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE predictions
  SET commit_status = 'confirmed', commit_tx = p_tx, commit_slot = p_slot, committed_at = p_at
  WHERE id = p_id AND commit_status = 'pending';
$$;
REVOKE ALL ON FUNCTION confirm_prediction(uuid, text, bigint, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION confirm_prediction(uuid, text, bigint, timestamptz) TO arena_chain;

-- Solo tras comprobar que el intento no se registró en cadena. Un timeout
-- de RPC no es un fallo definitivo. Se conserva la firma para auditoría.
CREATE FUNCTION fail_prediction(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.predictions SET commit_status = 'failed'
    WHERE id = p_id AND commit_status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'el intento no existe o ya no está pendiente';
  END IF;
END $$;
REVOKE ALL ON FUNCTION fail_prediction(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fail_prediction(uuid) TO arena_chain;

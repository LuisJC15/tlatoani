-- Instalación exclusiva del clúster aislado de replay.mjs.
CREATE ROLE web_reader LOGIN NOINHERIT;
ALTER ROLE web_reader SET default_transaction_read_only = on;
ALTER ROLE web_reader SET lock_timeout = '600ms';
ALTER ROLE web_reader SET statement_timeout = '1500ms';

CREATE TABLE reader_rounds (
  code text PRIMARY KEY CHECK (code ~ '^[0-9]{3}$' OR code='local'),
  market_id uuid UNIQUE NOT NULL, agent_id uuid,
  source text NOT NULL CHECK (source IN ('archive','unverified','fixture')),
  CHECK ((source='fixture') = (code='local')),
  CHECK ((source='unverified') = (agent_id IS NULL))
);
-- La evidencia se materializa al confirmar, en la misma transacción del verificador.
-- No guardar el payload ni claves en esta tabla.
CREATE TABLE reader_reference (
  prediction_id uuid PRIMARY KEY REFERENCES predictions,
  market_id uuid NOT NULL, agent_id uuid NOT NULL, agent_key text NOT NULL,
  pda text NOT NULL, spec_hash bytea NOT NULL, config_hash bytea NOT NULL,
  question text NOT NULL, opens_at timestamptz NOT NULL, locks_at timestamptz NOT NULL,
  revision integer NOT NULL, commitment bytea NOT NULL, signature text UNIQUE NOT NULL,
  slot bigint NOT NULL, committed_at timestamptz NOT NULL,
  UNIQUE (market_id,agent_id,revision)
);
CREATE FUNCTION capture_reader_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO reader_reference
  SELECT NEW.id, m.id, a.id, a.onchain_pubkey, m.onchain_pda, m.spec_hash, av.config_hash,
         m.question, m.opens_at, m.locks_at, NEW.revision, NEW.commitment, NEW.commit_tx,
         NEW.commit_slot, NEW.committed_at
  FROM markets m JOIN agents a ON a.id=NEW.agent_id
  JOIN agent_versions av ON av.id=NEW.agent_version_id AND av.agent_id=a.id
  WHERE m.id=NEW.market_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Confirmación sin referencias'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION capture_reader_evidence() FROM PUBLIC;
CREATE TRIGGER capture_reader_evidence AFTER UPDATE OF commit_status ON predictions
  FOR EACH ROW WHEN (OLD.commit_status='pending' AND NEW.commit_status='confirmed')
  EXECUTE FUNCTION capture_reader_evidence();

-- Prueba local sin firma, slot ni PDA. Nunca entra en predictions ni acredita devnet.
CREATE TABLE reader_fixture (
  market_id uuid NOT NULL, agent_id uuid NOT NULL, revision integer NOT NULL,
  question text NOT NULL, locks_at timestamptz NOT NULL, revealed_at timestamptz,
  commitment bytea NOT NULL, payload_canonical text NOT NULL, salt bytea NOT NULL,
  PRIMARY KEY(market_id,agent_id,revision)
);
CREATE VIEW reader_catalog AS SELECT code FROM reader_rounds;
GRANT SELECT ON reader_catalog TO web_reader;

CREATE VIEW public.round_reader WITH (security_barrier = true) AS
WITH scoped AS (
  SELECT d.code,d.source,m.id AS market_id,a.id AS agent_id,m.question,m.locks_at,
         f.revision,f.commit_tx AS signature,f.committed_at,f.commit_slot AS slot,f.commitment,
         r.payload,r.payload_canonical,r.salt,r.revealed_at
  FROM reader_rounds d JOIN reader_reference x
    ON d.source='archive' AND d.market_id=x.market_id AND d.agent_id=x.agent_id
  JOIN markets m ON m.id=x.market_id AND m.onchain_pda=x.pda AND m.spec_hash=x.spec_hash
    AND m.question=x.question AND m.opens_at=x.opens_at AND m.locks_at=x.locks_at
  JOIN agents a ON a.id=x.agent_id AND a.onchain_pubkey=x.agent_key
  JOIN final_predictions f ON f.id=x.prediction_id AND f.market_id=m.id AND f.agent_id=a.id
    AND f.revision=x.revision AND f.commitment=x.commitment AND f.commit_tx=x.signature
    AND f.commit_slot=x.slot AND f.committed_at=x.committed_at
  JOIN agent_versions av ON av.id=f.agent_version_id AND av.agent_id=a.id AND av.config_hash=x.config_hash
  LEFT JOIN prediction_reveals r ON r.prediction_id=f.id
    AND r.payload->>'agent_version'=av.version::text
    AND r.payload->>'config_hash'=encode(av.config_hash,'hex')
  WHERE f.committed_at >= m.opens_at AND f.committed_at <= statement_timestamp()
    AND NOT EXISTS (SELECT 1 FROM predictions newer
      WHERE newer.market_id=f.market_id AND newer.agent_id=f.agent_id
        AND newer.revision>f.revision AND newer.commit_status<>'failed')
  UNION ALL
  SELECT d.code,d.source,d.market_id,d.agent_id,t.question,t.locks_at,
         t.revision,NULL,NULL,NULL,t.commitment,t.payload_canonical::jsonb,t.payload_canonical,t.salt,t.revealed_at
  FROM reader_rounds d JOIN LATERAL (
    SELECT * FROM reader_fixture WHERE market_id=d.market_id AND agent_id=d.agent_id
    ORDER BY revision DESC LIMIT 1
  ) t ON d.source='fixture'
)
SELECT code,source,question,locks_at,statement_timestamp() >= locks_at AS closed,
       revision,signature,committed_at,slot,encode(commitment,'hex') AS commitment,
       CASE WHEN statement_timestamp() >= locks_at
             AND revealed_at BETWEEN locks_at AND statement_timestamp()
             AND payload = payload_canonical::jsonb
             AND payload->>'market_id' = market_id::text
             AND payload->>'agent_id' = agent_id::text
             AND payload->>'revision' = revision::text
             AND payload->>'v' = '1' AND octet_length(salt)=32
             AND jsonb_typeof(payload->'p_yes_bps')='number'
             AND (payload->>'p_yes_bps') ~ '^[1-9][0-9]{0,3}$'
             AND sha256(convert_to('TLATOANI/PRED/v1' || payload_canonical,'UTF8') || salt)=commitment
            THEN (payload->>'p_yes_bps')::int END AS bps
FROM scoped
UNION ALL
SELECT code,source,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
FROM reader_rounds WHERE source='unverified';
GRANT SELECT ON public.round_reader TO web_reader;

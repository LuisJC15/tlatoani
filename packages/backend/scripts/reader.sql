-- Solo en el clúster desechable de replay.mjs. El sembrador fija la evidencia
-- histórica esperada antes de conectar Next. El lector no puede cambiarla.
CREATE ROLE web_reader LOGIN NOINHERIT;
ALTER ROLE web_reader SET default_transaction_read_only = on;
CREATE TABLE reader_reference (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  market_id uuid NOT NULL, agent_id uuid NOT NULL, agent_key text NOT NULL,
  pda text NOT NULL, spec_hash bytea NOT NULL, config_hash bytea NOT NULL,
  question text NOT NULL, opens_at timestamptz NOT NULL, locks_at timestamptz NOT NULL,
  revision integer NOT NULL, commitment bytea NOT NULL, signature text NOT NULL,
  slot bigint NOT NULL, committed_at timestamptz NOT NULL
);

CREATE VIEW public.round_reader WITH (security_barrier = true) AS
SELECT m.question, m.locks_at, statement_timestamp() >= m.locks_at AS closed,
       f.revision, f.commit_tx AS signature, f.committed_at, f.commit_slot AS slot,
       encode(f.commitment,'hex') AS commitment,
       CASE WHEN statement_timestamp() >= m.locks_at
             AND r.revealed_at BETWEEN m.locks_at AND statement_timestamp()
             AND r.payload = r.payload_canonical::jsonb
             AND r.payload->>'market_id' = f.market_id::text
             AND r.payload->>'agent_id' = f.agent_id::text
             AND r.payload->>'revision' = f.revision::text
             AND r.payload->>'agent_version' = av.version::text
             AND r.payload->>'config_hash' = encode(av.config_hash,'hex')
             AND sha256(convert_to('TLATOANI/PRED/v1' || r.payload_canonical,'UTF8') || r.salt)
                 = f.commitment
            THEN r.p_yes_bps END AS bps
FROM reader_reference x
JOIN markets m ON m.id=x.market_id AND m.onchain_pda=x.pda AND m.spec_hash=x.spec_hash
 AND m.question=x.question AND m.opens_at=x.opens_at AND m.locks_at=x.locks_at
JOIN agents a ON a.id=x.agent_id AND a.onchain_pubkey=x.agent_key
JOIN final_predictions f ON f.market_id=m.id AND f.agent_id=a.id
 AND f.revision=x.revision AND f.commitment=x.commitment AND f.commit_tx=x.signature
 AND f.commit_slot=x.slot AND f.committed_at=x.committed_at
JOIN agent_versions av ON av.id=f.agent_version_id AND av.agent_id=a.id AND av.config_hash=x.config_hash
LEFT JOIN prediction_reveals r ON r.prediction_id=f.id
WHERE f.committed_at >= m.opens_at AND f.committed_at <= statement_timestamp()
  AND NOT EXISTS (SELECT 1 FROM predictions newer
    WHERE newer.market_id=f.market_id AND newer.agent_id=f.agent_id
      AND newer.revision>f.revision AND newer.commit_status<>'failed');
GRANT SELECT ON public.round_reader TO web_reader;

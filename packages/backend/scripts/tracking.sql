-- Solo en una restauración separada. El lector pierde acceso directo al archivo.
CREATE SCHEMA tracking;
ALTER VIEW public.round_reader SET SCHEMA tracking;
REVOKE SELECT ON tracking.round_reader FROM web_reader;
CREATE TABLE tracking.observations (
  code text PRIMARY KEY REFERENCES public.reader_rounds(code),
  market_id uuid UNIQUE NOT NULL, agent text NOT NULL, market_pda text NOT NULL,
  spec_hash text NOT NULL, receipts jsonb NOT NULL CHECK (jsonb_array_length(receipts)=3),
  verified boolean NOT NULL, checked_at timestamptz,
  CHECK (verified = (checked_at IS NOT NULL))
);
GRANT USAGE ON SCHEMA tracking TO verifier;
GRANT SELECT, INSERT, UPDATE(verified,checked_at) ON tracking.observations TO verifier;

CREATE VIEW public.round_reader WITH (security_barrier = true) AS
SELECT a.code,a.source,a.question,a.locks_at,a.closed,a.revision,a.signature,
       a.committed_at,a.slot,a.commitment,
       CASE WHEN a.source='fixture' OR (a.source='archive' AND a.closed AND o.verified)
         THEN a.bps END AS bps,
       CASE WHEN a.source<>'fixture' THEN jsonb_build_object(
         'checked',o.checked_at,'slot',o.receipts->2->>'slot') END AS network
FROM tracking.round_reader a
JOIN public.reader_rounds d ON d.code=a.code AND d.source=a.source
LEFT JOIN tracking.observations o
  ON o.code=d.code AND o.market_id=d.market_id AND o.verified AND o.checked_at<=statement_timestamp()
 AND (d.source='unverified' OR (
   a.revision=2 AND o.checked_at>=a.locks_at AND
   (SELECT count(*) FROM public.reader_reference x
      WHERE x.market_id=d.market_id AND x.agent_id=d.agent_id AND x.agent_key=o.agent
        AND x.pda=o.market_pda AND encode(x.spec_hash,'hex')=o.spec_hash
        AND x.revision BETWEEN 1 AND 2
        AND x.signature=o.receipts->x.revision->>'signature'
        AND x.slot::text=o.receipts->x.revision->>'slot'
        AND encode(x.commitment,'hex')=o.receipts->x.revision->>'commitment'
        AND x.committed_at=to_timestamp((o.receipts->x.revision->>'blockTime')::bigint)
   )=2
 ));
GRANT SELECT ON public.round_reader TO web_reader;

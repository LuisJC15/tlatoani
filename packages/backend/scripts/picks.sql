-- Extensión aditiva del laboratorio. Nunca se reescriben sesiones ni apoyos.
BEGIN;
CREATE TABLE demo.picks (
  market text CHECK (market IN ('BTC','ETH','SOL')),
  round_id integer NOT NULL,
  token text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('up','not_up')),
  PRIMARY KEY (market,round_id,token)
);

CREATE FUNCTION demo.predict(t text,m text,r integer,d text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text;
BEGIN
  IF m NOT IN ('BTC','ETH','SOL') OR d NOT IN ('up','not_up') THEN RETURN 'invalid'; END IF;
  IF NOT demo.allow_request('predictions',300) THEN RETURN 'limited'; END IF;
  IF NOT EXISTS (SELECT FROM demo.sessions WHERE token=t AND expires>clock_timestamp()) THEN RETURN 'expired'; END IF;
  IF NOT demo.allow_request('pick:' || t,12) THEN RETURN 'limited'; END IF;
  SELECT direction INTO previous FROM demo.picks WHERE token=t AND market=m AND round_id=r;
  IF previous IS NOT NULL THEN
    RETURN CASE WHEN previous=d THEN 'existing' ELSE 'conflict' END;
  END IF;
  INSERT INTO demo.picks
    SELECT m,r,t,d WHERE r=floor(extract(epoch FROM clock_timestamp())/180)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  RETURN 'saved';
END $$;

-- El mismo instante de sentencia gobierna el pronóstico personal y el de los agentes.
CREATE FUNCTION demo.participation(t text,m text,r integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  state jsonb := demo.snapshot(t,m,r);
  own text;
BEGIN
  IF state IS NULL THEN RETURN NULL; END IF;
  SELECT p.direction INTO own FROM demo.picks p
    JOIN demo.sessions s USING(token)
    WHERE p.market=m AND p.round_id=(state->>'id')::int AND p.token=t
      AND s.expires>statement_timestamp();
  state := state || jsonb_build_object('submitted',own IS NOT NULL);
  IF (state->>'closed')::boolean THEN
    state := state || jsonb_build_object('direction',own);
  END IF;
  RETURN state;
END $$;
REVOKE ALL ON FUNCTION demo.predict(text,text,integer,text),demo.participation(text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION demo.predict(text,text,integer,text),demo.participation(text,text,integer) TO spectator;
COMMIT;

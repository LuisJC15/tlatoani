-- Laboratorio independiente. Ninguna tabla del archivo ni rol de custodia.
CREATE ROLE spectator LOGIN NOINHERIT;
ALTER ROLE spectator SET statement_timeout='2s';
ALTER ROLE spectator SET lock_timeout='1s';
CREATE SCHEMA demo;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Semilla local de la simulación. Hace que consultar la ronda anterior no
-- publique el mismo par fijo de porcentajes de todas las rondas futuras.
CREATE TABLE demo.fixture (seed uuid NOT NULL);
INSERT INTO demo.fixture VALUES (gen_random_uuid());
CREATE TABLE demo.sessions (
  token text PRIMARY KEY CHECK (token ~ '^[a-f0-9]{64}$'),
  expires timestamptz NOT NULL
);
CREATE TABLE demo.ballots (
  market text CHECK (market IN ('BTC','ETH','SOL')),
  round_id integer NOT NULL, token text NOT NULL,
  agent text NOT NULL CHECK (agent IN ('ocelote','quetzal')),
  PRIMARY KEY (market,round_id,token)
);
CREATE TABLE demo.limits (bucket text PRIMARY KEY, minute bigint NOT NULL, hits int NOT NULL);

-- Ventana fija por minuto. Es una defensa de laboratorio, no una prueba de identidad.
CREATE FUNCTION demo.allow_request(k text, cap int) RETURNS boolean
LANGUAGE sql SET search_path=pg_catalog AS $$
  INSERT INTO demo.limits AS l VALUES(k,floor(extract(epoch FROM clock_timestamp())/60),1)
  ON CONFLICT (bucket) DO UPDATE SET minute=excluded.minute,
    hits=CASE WHEN l.minute=excluded.minute THEN least(l.hits+1,cap+1) ELSE 1 END
  RETURNING hits<=cap
$$;

CREATE FUNCTION demo.start_session(t text, fresh text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM demo.sessions WHERE token=t AND expires>clock_timestamp()) THEN RETURN 'existing'; END IF;
  IF NOT demo.allow_request('sessions',60) THEN RETURN 'limited'; END IF;
  DELETE FROM demo.sessions WHERE expires<=clock_timestamp();
  DELETE FROM demo.limits WHERE minute<floor(extract(epoch FROM clock_timestamp())/60)-2;
  INSERT INTO demo.sessions VALUES(fresh,clock_timestamp()+interval '24 hours');
  RETURN 'created';
END $$;

-- Rondas ficticias de tres minutos, identificadas por mercado y ventana UTC.
CREATE FUNCTION demo.vote(t text,m text,r integer,a text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous text;
BEGIN
  IF m NOT IN ('BTC','ETH','SOL') OR a NOT IN ('ocelote','quetzal') THEN RETURN 'invalid'; END IF;
  IF NOT demo.allow_request('votes',300) THEN RETURN 'limited'; END IF;
  IF NOT EXISTS (SELECT FROM demo.sessions WHERE token=t AND expires>clock_timestamp()) THEN RETURN 'expired'; END IF;
  IF NOT demo.allow_request(t,12) THEN RETURN 'limited'; END IF;
  SELECT agent INTO previous FROM demo.ballots WHERE token=t AND market=m AND round_id=r;
  IF previous IS NOT NULL THEN
    RETURN CASE WHEN previous=a THEN 'existing' ELSE 'conflict' END;
  END IF;
  INSERT INTO demo.ballots
    SELECT m,r,t,a WHERE r=floor(extract(epoch FROM clock_timestamp())/180)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  RETURN 'saved';
END $$;

CREATE FUNCTION demo.snapshot(t text,m text,r integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  now_at timestamptz := statement_timestamp();
  current_id integer := floor(extract(epoch FROM now_at)/180);
  id integer := coalesce(r,current_id);
  closing timestamptz := to_timestamp((id+1)::bigint*180);
  result jsonb;
  sample bytea;
BEGIN
  IF m NOT IN ('BTC','ETH','SOL') OR id NOT BETWEEN current_id-480 AND current_id THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('market',m,'id',id,'current',current_id,'closes',closing,
    'remaining',greatest(0,ceil(extract(epoch FROM closing-now_at)*1000)),
    'mine',(SELECT b.agent FROM demo.ballots b JOIN demo.sessions s USING(token)
       WHERE b.market=m AND b.round_id=id AND b.token=t AND s.expires>now_at))
    INTO result;
  IF now_at>=closing THEN
    -- Ejemplos independientes de cualquier precio, resultado o transacción.
    SELECT sha256(convert_to(seed::text || ':' || m || ':' || id::text,'UTF8'))
      INTO STRICT sample FROM demo.fixture;
    result := result || jsonb_build_object('closed',true,
      'forecast',jsonb_build_array(30+get_byte(sample,0)%41,30+get_byte(sample,1)%41),
      'counts',(SELECT jsonb_build_array(count(*) FILTER(WHERE agent='ocelote'),
        count(*) FILTER(WHERE agent='quetzal')) FROM demo.ballots WHERE market=m AND round_id=id));
  ELSE
    result := result || jsonb_build_object('closed',false);
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA demo FROM PUBLIC;
GRANT USAGE ON SCHEMA demo TO spectator;
GRANT EXECUTE ON FUNCTION demo.start_session(text,text), demo.vote(text,text,integer,text),
  demo.snapshot(text,text,integer) TO spectator;

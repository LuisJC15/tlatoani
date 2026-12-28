-- Extensión privada del laboratorio. Nunca conceder al lector web.
CREATE TABLE synthetic_pairs (
  market_id uuid NOT NULL REFERENCES markets(id),
  revision integer NOT NULL CHECK (revision > 0),
  as_of timestamptz NOT NULL,
  snapshot_hash bytea NOT NULL CHECK (octet_length(snapshot_hash) = 32),
  ocelote_id uuid NOT NULL UNIQUE REFERENCES predictions(id),
  quetzal_id uuid NOT NULL UNIQUE REFERENCES predictions(id),
  CHECK (ocelote_id <> quetzal_id),
  PRIMARY KEY (market_id, revision)
);
GRANT SELECT, INSERT ON synthetic_pairs TO arena_app;

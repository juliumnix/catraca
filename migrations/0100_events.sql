-- F02: eventos (R01 campos e limites, R02 nasce rascunho).
-- Ids são strings `evt_` + 8 caracteres. O preço fica em centavos inteiros; o ingresso (F03) copia o preço na compra (R03).
CREATE TABLE events (
  id           text PRIMARY KEY,
  organizer_id uuid NOT NULL REFERENCES users (id),
  name         text NOT NULL CHECK (length(btrim(name)) > 0),
  starts_at    timestamptz NOT NULL,
  location     text NOT NULL CHECK (length(btrim(location)) > 0),
  capacity     integer NOT NULL CHECK (capacity >= 1),
  price_cents  integer NOT NULL CHECK (price_cents > 0),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX events_organizer_idx ON events (organizer_id, starts_at);
CREATE INDEX events_status_starts_idx ON events (status, starts_at);

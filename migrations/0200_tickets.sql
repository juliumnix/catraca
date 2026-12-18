-- F03: ingressos (R05 vagas = pendentes + confirmados, R06 nasce pendente, R09 código único).
-- Ids são strings `tkt_` + 8 caracteres. `price_cents` copia o preço do evento no instante da compra (R03).
-- O número do cartão NUNCA tem coluna aqui: ele só trafega em memória até o gateway (F04).
CREATE TABLE tickets (
  id            text PRIMARY KEY,
  event_id      text NOT NULL REFERENCES events (id),
  code          text NOT NULL UNIQUE CHECK (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{8}$'),
  buyer_user_id uuid NULL REFERENCES users (id),
  buyer_email   text NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('storefront', 'partner')),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  price_cents   integer NOT NULL CHECK (price_cents > 0),
  checked_in    boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tickets_event_status_idx ON tickets (event_id, status);
CREATE INDEX tickets_buyer_idx ON tickets (buyer_user_id, created_at DESC);

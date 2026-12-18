-- F04: respostas agendadas do gateway simulado (R08, F04-A3).
-- Cada ingresso tem no máximo um job (`ticket_id` único). O worker consome com FOR UPDATE SKIP LOCKED quando `due_at` vence;
-- como o agendamento mora no banco, reiniciar a aplicação não perde nem duplica pagamentos pendentes.
-- O número do cartão NUNCA tem coluna aqui: só o desfecho já decidido (`approved`/`declined`) é guardado.
CREATE TABLE payment_jobs (
  id           bigserial PRIMARY KEY,
  ticket_id    text NOT NULL UNIQUE REFERENCES tickets (id),
  outcome      text NOT NULL CHECK (outcome IN ('approved', 'declined')),
  due_at       timestamptz NOT NULL,
  processed_at timestamptz NULL
);

CREATE INDEX payment_jobs_due_idx ON payment_jobs (due_at) WHERE processed_at IS NULL;

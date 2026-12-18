import crypto from 'node:crypto';
import { validateEventInput } from './validate.js';

// code: 'invalid_request' (campos inválidos; `errors` lista as mensagens) | 'capacity_below_occupied' (R03)
//     | 'not_found' (inexistente ou de outro organizador, R13) | 'cancelled' (evento cancelado não edita nem publica, R11)
export class EventError extends Error {
  constructor(code, message, errors = [message]) {
    super(message);
    this.name = 'EventError';
    this.code = code;
    this.errors = errors;
  }
}

const ID_RE = /^evt_[0-9a-z]{8}$/;
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function newId() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 36];
  return `evt_${s}`;
}

// O serviço devolve camelCase e, por conveniência dos outros módulos, os mesmos campos em snake_case (colunas da tabela).
function toEvent(r) {
  if (!r) return null;
  return {
    id: r.id,
    organizerId: r.organizer_id,
    name: r.name,
    startsAt: r.starts_at,
    location: r.location,
    capacity: r.capacity,
    priceCents: r.price_cents,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    organizer_id: r.organizer_id,
    starts_at: r.starts_at,
    price_cents: r.price_cents,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export function createEventsService(ctx) {
  const { db } = ctx;

  // R03: as vagas ocupadas vêm de ctx.services.seats (F03), lido em tempo de chamada. Antes do F03 o serviço não existe e
  // nada está ocupado (a tabela tickets ainda não existe), então o resultado é 0.
  async function occupiedSeats(eventId, client) {
    const seats = ctx.services.seats;
    return seats?.occupied ? Number(await seats.occupied(eventId, client)) : 0;
  }

  async function get(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return null;
    const { rows } = await db.query('SELECT * FROM events WHERE id = $1', [id]);
    return toEvent(rows[0]);
  }

  // R13: null se o evento não existir ou não for do organizador.
  async function getOwned(id, organizerId) {
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof organizerId !== 'string') return null;
    const { rows } = await db.query('SELECT * FROM events WHERE id = $1 AND organizer_id = $2', [id, organizerId]);
    return toEvent(rows[0]);
  }

  // R02: só publicados e não cancelados, por início.
  async function listPublished() {
    const { rows } = await db.query(
      "SELECT * FROM events WHERE status = 'published' ORDER BY starts_at, id",
    );
    return rows.map(toEvent);
  }

  async function listByOrganizer(organizerId) {
    const { rows } = await db.query('SELECT * FROM events WHERE organizer_id = $1 ORDER BY starts_at, id', [organizerId]);
    return rows.map(toEvent);
  }

  // fields: { name, startsAt, location, capacity, price } (price em reais: "100,00"). R01/R02: nasce rascunho.
  async function create(organizerId, fields) {
    const { errors, values } = validateEventInput(fields ?? {});
    if (errors.length) throw new EventError('invalid_request', errors[0], errors);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const { rows } = await db.query(
          `INSERT INTO events (id, organizer_id, name, starts_at, location, capacity, price_cents, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft') RETURNING *`,
          [newId(), organizerId, values.name, values.startsAt, values.location, values.capacity, values.priceCents],
        );
        return toEvent(rows[0]);
      } catch (err) {
        if (err.code === '23505' && err.constraint === 'events_pkey') continue; // colisão de id: tenta outro
        throw err;
      }
    }
    throw new Error('não foi possível gerar um id de evento único');
  }

  // Edita os campos enviados (ausente = mantém). Vale em draft e published. Trava a linha do evento (a compra do F03 também)
  // para a checagem de lotação (R03) não correr contra uma venda. Preço novo vale só para compras futuras: o ingresso copia o preço.
  async function update(id, organizerId, fields) {
    return db.withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE', [id, organizerId]);
      const current = rows[0] && toEvent(rows[0]);
      if (!current) throw new EventError('not_found', 'Evento não encontrado.');
      if (current.status === 'cancelled') throw new EventError('cancelled', 'Evento cancelado não pode ser editado.');

      const { errors, values } = validateEventInput(fields ?? {}, { partial: true, current });
      if (errors.length) throw new EventError('invalid_request', errors[0], errors);

      if (values.capacity !== undefined) {
        const occupied = await occupiedSeats(id, client);
        if (values.capacity < occupied) {
          const msg = `A lotação não pode ser menor que as vagas ocupadas (${occupied}).`;
          throw new EventError('capacity_below_occupied', msg);
        }
      }

      const merged = { ...current, ...values };
      const { rows: updated } = await client.query(
        `UPDATE events SET name = $2, starts_at = $3, location = $4, capacity = $5, price_cents = $6, updated_at = now()
         WHERE id = $1 AND status = $7 RETURNING *`,
        [id, merged.name, merged.startsAt, merged.location, merged.capacity, merged.priceCents, current.status],
      );
      if (!updated[0]) throw new EventError('cancelled', 'Evento cancelado não pode ser editado.'); // status mudou entre a leitura e a escrita
      return toEvent(updated[0]);
    });
  }

  // draft → published (R02). Publicar de novo é idempotente; cancelado → 'cancelled' (R11). Devolve o evento.
  async function publish(id, organizerId) {
    return db.withTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE', [id, organizerId]);
      const current = rows[0];
      if (!current) throw new EventError('not_found', 'Evento não encontrado.');
      if (current.status === 'cancelled') throw new EventError('cancelled', 'Evento cancelado não pode ser publicado.');
      if (current.status === 'published') return toEvent(current);
      const { rows: updated } = await client.query(
        "UPDATE events SET status = 'published', updated_at = now() WHERE id = $1 AND status = 'draft' RETURNING *",
        [id],
      );
      if (!updated[0]) throw new EventError('cancelled', 'Evento cancelado não pode ser publicado.');
      return toEvent(updated[0]);
    });
  }

  return { get, getOwned, listPublished, listByOrganizer, create, update, publish, occupiedSeats };
}

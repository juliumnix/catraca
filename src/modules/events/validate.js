// Validação e formatação dos campos de evento (R01). Funções puras: não tocam no banco.

export const MAX_NAME = 120;
export const MAX_LOCATION = 200;
export const MAX_CAPACITY = 1_000_000;
export const MAX_PRICE_CENTS = 100_000_000; // R$ 1.000.000,00

// Horário sem deslocamento (o que o <input type="datetime-local"> envia) é horário de Brasília (UTC-3, sem horário de verão).
const BR_OFFSET_MIN = -180;

const text = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

// "10" | "10,5" | "10.50" | "R$ 350,00" → centavos inteiros (> 0), ou null se inválido.
export function parsePrice(value) {
  const s = text(value).replace(/^R\$\s*/i, '');
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > MAX_PRICE_CENTS) return null;
  return cents;
}

// Inteiro ≥ 1 (somente dígitos; "1.5", "-3", "abc" e "" são inválidos).
export function parseCapacity(value) {
  const s = text(value);
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_CAPACITY ? n : null;
}

// "2027-01-20T21:00" (horário de Brasília) ou com Z/deslocamento → Date, ou null se inválido (inclui 31/02).
export function parseStartsAt(value) {
  const s = text(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  const sec = Number(m[6] ?? 0);
  let offsetMin = BR_OFFSET_MIN;
  if (m[7]) {
    if (m[7].toUpperCase() === 'Z') offsetMin = 0;
    else {
      const sign = m[7][0] === '-' ? -1 : 1;
      const digits = m[7].slice(1).replace(':', '');
      offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
    }
  }
  const asUtc = new Date(Date.UTC(y, mo - 1, d, h, mi, sec));
  if (
    asUtc.getUTCFullYear() !== y ||
    asUtc.getUTCMonth() !== mo - 1 ||
    asUtc.getUTCDate() !== d ||
    asUtc.getUTCHours() !== h ||
    asUtc.getUTCMinutes() !== mi ||
    sec > 59
  ) {
    return null;
  }
  return new Date(asUtc.getTime() - offsetMin * 60_000);
}

const pad = (n) => String(n).padStart(2, '0');
const toBr = (date) => new Date(date.getTime() + BR_OFFSET_MIN * 60_000);

// Date → "2027-01-20T21:00" (valor do campo datetime-local, horário de Brasília).
export function formatInput(date) {
  const d = toBr(new Date(date));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// Date → "20/01/2027 21:00" (horário de Brasília).
export function formatDateTime(date) {
  const d = toBr(new Date(date));
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 35000 → "R$ 350,00"; 123456 → "R$ 1.234,56".
export function formatMoney(cents) {
  const n = Number(cents);
  const reais = Math.trunc(n / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${pad(Math.abs(n) % 100)}`;
}

/**
 * Valida os campos do formulário.
 *  - `partial: false` (criação): todos os campos são obrigatórios.
 *  - `partial: true` (edição): campo ausente (undefined) mantém o valor atual; campo presente mas vazio/ruim é erro.
 *    O início só precisa ser futuro se mudou em relação a `current.startsAt` (reenviar o formulário de um evento já
 *    iniciado sem mexer na data não é rejeitado; mudar para o passado é, R01).
 * Devolve { errors: string[], values } — `values` só tem os campos aceitos, já convertidos
 * ({name, startsAt: Date, location, capacity: int, priceCents: int}).
 */
export function validateEventInput(input = {}, { partial = false, current = null, now = new Date() } = {}) {
  const errors = [];
  const values = {};
  const present = (k) => !partial || input[k] !== undefined;

  if (present('name')) {
    const name = text(input.name);
    if (!name) errors.push('Informe o nome do evento.');
    else if (name.length > MAX_NAME) errors.push(`O nome deve ter até ${MAX_NAME} caracteres.`);
    else values.name = name;
  }
  if (present('location')) {
    const location = text(input.location);
    if (!location) errors.push('Informe o local do evento.');
    else if (location.length > MAX_LOCATION) errors.push(`O local deve ter até ${MAX_LOCATION} caracteres.`);
    else values.location = location;
  }
  if (present('capacity')) {
    const capacity = parseCapacity(input.capacity);
    if (capacity === null) errors.push('A lotação deve ser um número inteiro maior ou igual a 1.');
    else values.capacity = capacity;
  }
  if (present('price')) {
    const priceCents = parsePrice(input.price);
    if (priceCents === null) errors.push('O preço deve ser maior que R$ 0,00 (ex.: 100,00).');
    else values.priceCents = priceCents;
  }
  if (present('startsAt')) {
    const startsAt = parseStartsAt(input.startsAt);
    if (!startsAt) errors.push('Informe a data e a hora de início (ex.: 2027-01-20T21:00).');
    else if (partial && current && startsAt.getTime() === new Date(current.startsAt).getTime()) values.startsAt = startsAt;
    else if (startsAt.getTime() <= now.getTime()) errors.push('A data de início deve estar no futuro.');
    else values.startsAt = startsAt;
  }
  return { errors, values };
}

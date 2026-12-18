import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePrice,
  parseCapacity,
  parseStartsAt,
  formatMoney,
  formatInput,
  formatDateTime,
  validateEventInput,
} from '../../src/modules/events/validate.js';

test('F02-A1 (R01): preço em reais vira centavos inteiros; zero, negativo e lixo são inválidos', () => {
  assert.equal(parsePrice('10'), 1000);
  assert.equal(parsePrice('10,5'), 1050);
  assert.equal(parsePrice('10.50'), 1050);
  assert.equal(parsePrice('100,00'), 10000);
  assert.equal(parsePrice('R$ 350,00'), 35000);
  assert.equal(parsePrice(' 0,01 '), 1);
  assert.equal(parsePrice('19.99'), 1999); // sem erro de ponto flutuante
  for (const bad of ['0', '0,00', '-1', '-0,5', 'abc', '', '  ', '10,555', '1,000.00', '1e3', '10 reais', null, undefined, '99999999999']) {
    assert.equal(parsePrice(bad), null, `deveria rejeitar ${JSON.stringify(bad)}`);
  }
});

test('F02-A1 (R01): lotação é inteiro ≥ 1', () => {
  assert.equal(parseCapacity('1'), 1);
  assert.equal(parseCapacity(' 250 '), 250);
  for (const bad of ['0', '-3', 'abc', '', '1.5', '1,5', '2e3', null, undefined, '99999999999']) {
    assert.equal(parseCapacity(bad), null, `deveria rejeitar ${JSON.stringify(bad)}`);
  }
});

test('F02-A2 (R01): início é interpretado no horário de Brasília quando não traz deslocamento', () => {
  assert.equal(parseStartsAt('2027-01-20T21:00').toISOString(), '2027-01-21T00:00:00.000Z');
  assert.equal(parseStartsAt('2027-01-20T21:00:30').toISOString(), '2027-01-21T00:00:30.000Z');
  assert.equal(parseStartsAt('2027-01-20T21:00Z').toISOString(), '2027-01-20T21:00:00.000Z');
  assert.equal(parseStartsAt('2027-01-20T21:00-03:00').toISOString(), '2027-01-21T00:00:00.000Z');
  assert.equal(parseStartsAt('2027-01-20T21:00+0100').toISOString(), '2027-01-20T20:00:00.000Z');
  for (const bad of ['', 'abc', '2027-01-20', '2027-02-30T10:00', '2027-13-01T10:00', '2027-01-20T25:00', null, undefined]) {
    assert.equal(parseStartsAt(bad), null, `deveria rejeitar ${JSON.stringify(bad)}`);
  }
});

test('formatação: dinheiro R$ 350,00, data de Brasília e valor do campo datetime-local', () => {
  assert.equal(formatMoney(35000), 'R$ 350,00');
  assert.equal(formatMoney(1050), 'R$ 10,50');
  assert.equal(formatMoney(5), 'R$ 0,05');
  assert.equal(formatMoney(123456789), 'R$ 1.234.567,89');
  const d = new Date('2027-01-21T00:00:00Z');
  assert.equal(formatInput(d), '2027-01-20T21:00');
  assert.equal(formatDateTime(d), '20/01/2027 21:00');
});

test('F02-A2 (R01): início agora ou no passado é rejeitado; futuro é aceito', () => {
  const now = new Date('2027-01-10T12:00:00Z'); // 09:00 em Brasília
  const base = { name: 'X', location: 'Y', capacity: '1', price: '1' };
  const check = (startsAt) => validateEventInput({ ...base, startsAt }, { now });
  assert.equal(check('2027-01-10T09:00').errors.length, 1); // exatamente agora
  assert.equal(check('2027-01-09T09:00').errors.length, 1); // ontem
  assert.equal(check('2027-01-10T09:01').errors.length, 0); // um minuto depois
});

test('F02-A1 (R01): todos os campos são obrigatórios na criação; na edição, ausente mantém o valor', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  assert.equal(validateEventInput({}, { now }).errors.length, 5);
  const current = { startsAt: new Date('2027-01-05T12:00:00Z') }; // já passou
  // edição parcial: só o preço
  const r = validateEventInput({ price: '150,00' }, { partial: true, current, now });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.values, { priceCents: 15000 });
  // reenviar o mesmo início (já passado) sem mudar não é erro; mudar para o passado é
  assert.deepEqual(validateEventInput({ startsAt: '2027-01-05T09:00' }, { partial: true, current, now }).errors, []);
  assert.equal(validateEventInput({ startsAt: '2027-01-04T09:00' }, { partial: true, current, now }).errors.length, 1);
  // presente mas vazio é erro
  assert.equal(validateEventInput({ name: '   ' }, { partial: true, current, now }).errors.length, 1);
});

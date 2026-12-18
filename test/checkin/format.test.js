import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney } from '../../src/modules/checkin/format.js';

test('F06-A3 (R12, F06-C10): formatação de moeda R$ 350,00', () => {
  assert.equal(formatMoney(35000), 'R$ 350,00');
  assert.equal(formatMoney(0), 'R$ 0,00');
  assert.equal(formatMoney(5), 'R$ 0,05');
  assert.equal(formatMoney(150), 'R$ 1,50');
  assert.equal(formatMoney(25000), 'R$ 250,00');
  assert.equal(formatMoney(123456), 'R$ 1.234,56');
  assert.equal(formatMoney(100000000), 'R$ 1.000.000,00');
  assert.ok(!formatMoney(35000).includes(' '), 'espaço comum, não NBSP');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outcomeFor, pickDelayMs } from '../../src/modules/gateway/rules.js';

const FAST = { minMs: 2_000, maxMs: 5_000 };
const SLOW = { minMs: 30_000, maxMs: 40_000 };

test('F04-A1 (R08): tabela de finais: 0001 aprova rápido, 0002 recusa rápido, 0003 aprova lento, 0004 recusa lento', () => {
  assert.deepEqual(outcomeFor('4000000000000001'), { outcome: 'approved', ...FAST });
  assert.deepEqual(outcomeFor('4000000000000002'), { outcome: 'declined', ...FAST });
  assert.deepEqual(outcomeFor('4000000000000003'), { outcome: 'approved', ...SLOW });
  assert.deepEqual(outcomeFor('4000000000000004'), { outcome: 'declined', ...SLOW });
});

test('F04-A1 (R08): qualquer outro final recusa rápido (0, 5 a 9)', () => {
  for (const d of ['0', '5', '6', '7', '8', '9']) {
    assert.deepEqual(outcomeFor(`411111111111111${d}`), { outcome: 'declined', ...FAST }, `final ${d}`);
  }
});

test('F04-A1: só o ÚLTIMO dígito decide (0001 no meio do número não conta)', () => {
  assert.equal(outcomeFor('1000000000000009').outcome, 'declined');
  assert.equal(outcomeFor('3333333333333331').outcome, 'approved');
  assert.deepEqual(outcomeFor('3333333333333331'), { outcome: 'approved', ...FAST });
});

test('F04-A1: entrada estranha cai no padrão (recusa rápida) sem lançar', () => {
  for (const v of ['', 'abc', undefined, null, 12345, {}]) {
    assert.deepEqual(outcomeFor(v), { outcome: 'declined', ...FAST });
  }
});

test('F04-A1: outcomeFor devolve cópia (alterar o resultado não contamina a tabela)', () => {
  const a = outcomeFor('4000000000000001');
  a.outcome = 'declined';
  assert.equal(outcomeFor('4000000000000001').outcome, 'approved');
});

test('F04-A1/A4: o atraso sorteado fica dentro da faixa (extremos inclusive)', () => {
  assert.equal(pickDelayMs(FAST, 1, () => 0), 2_000);
  assert.equal(pickDelayMs(FAST, 1, () => 0.999999), 5_000);
  assert.equal(pickDelayMs(SLOW, 1, () => 0), 30_000);
  assert.equal(pickDelayMs(SLOW, 1, () => 0.999999), 40_000);
  for (let i = 0; i < 2_000; i++) {
    const f = pickDelayMs(FAST);
    const s = pickDelayMs(SLOW);
    assert.ok(f >= 2_000 && f <= 5_000, `rápido fora da faixa: ${f}`);
    assert.ok(s >= 30_000 && s <= 40_000, `lento fora da faixa: ${s}`);
  }
});

test('F04-A1: o sorteio é uniforme (usa a faixa toda, não só um ponto)', () => {
  const samples = Array.from({ length: 2_000 }, () => pickDelayMs(FAST));
  assert.ok(Math.min(...samples) < 2_500 && Math.max(...samples) > 4_500);
});

test('F04-A4: GATEWAY_DELAY_SCALE multiplica o atraso (padrão 1 = brief; 0.001 nos testes; 0 = imediato)', () => {
  assert.equal(pickDelayMs(FAST, 1, () => 0), 2_000);
  assert.equal(pickDelayMs(FAST, 0.001, () => 0), 2);
  assert.equal(pickDelayMs(SLOW, 0.001, () => 0.999999), 40);
  assert.equal(pickDelayMs(SLOW, 0.5, () => 0), 15_000);
  assert.equal(pickDelayMs(FAST, 0, () => 0.5), 0);
  assert.equal(pickDelayMs(FAST, undefined, () => 0), 2_000);
  assert.equal(pickDelayMs(FAST, Number.NaN, () => 0), 2_000);
  assert.equal(pickDelayMs(FAST, -3, () => 0), 2_000);
});

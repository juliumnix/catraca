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

test('F04-A1 (R08, F04-C02): o FINAL DE 4 DÍGITOS decide: só 0001..0004 são especiais, qualquer outro final recusa rápido', () => {
  const approvedFast = { outcome: 'approved', ...FAST };
  const declinedFast = { outcome: 'declined', ...FAST };
  const declinedSlow = { outcome: 'declined', ...SLOW };
  const approvedSlow = { outcome: 'approved', ...SLOW };
  const table = [
    ['4000000000000001', approvedFast],
    ['4000000000000002', declinedFast],
    ['4000000000000003', approvedSlow],
    ['4000000000000004', declinedSlow],
    ['4000000000000005', declinedFast],
    ['4000000000000009', declinedFast],
    ['4000000000000010', declinedFast],
    ['4000000000000011', declinedFast],
    ['4000000000000013', declinedFast],
    ['4000000000000021', declinedFast],
    ['4000000000000101', declinedFast],
    ['4000000000001001', declinedFast],
    ['4000000000001111', declinedFast],
    ['4000000000004444', declinedFast],
    ['4000000000009999', declinedFast],
    ['4000000000000000', declinedFast],
    ['4111111111111111', declinedFast], // cartões de teste conhecidos
    ['4242424242424242', declinedFast],
    ['5555555555554444', declinedFast],
    ['4929123412341231', declinedFast],
    // o final "0001" em outra posição não conta; só os 4 últimos dígitos
    ['1000000000000009', declinedFast],
    ['0001000000000000', declinedFast],
    ['3333333333330001', approvedFast],
    ['9999999999990003', approvedSlow],
  ];
  for (const [card, expected] of table) assert.deepEqual(outcomeFor(card), expected, `final ${card.slice(-4)} (${card.slice(0, 4)}…)`);
});

test('F04-A1 (R08): finais 0001..0004 exigem os 4 dígitos: um último dígito igual não basta', () => {
  for (const last of [1, 2, 3, 4]) {
    for (const mid of ['11', '21', '41', '99', '10']) {
      const card = `400000000000${mid}0${last}`; // final: ${mid}0${last} (último dígito 1..4, mas nunca 0001..0004)
      assert.equal(card.length, 16);
      assert.deepEqual(outcomeFor(card), { outcome: 'declined', ...FAST }, card.slice(-4));
    }
  }
  assert.equal(outcomeFor('4000000000000011').outcome, 'declined');
  assert.equal(outcomeFor('4000000000000013').outcome, 'declined'); // não é o "0003" lento
  assert.equal(outcomeFor('4000000000000013').minMs, 2_000);
  assert.equal(outcomeFor('5555555555554444').minMs, 2_000); // não é o "0004" lento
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

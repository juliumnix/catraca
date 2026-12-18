import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE_RE, TICKET_ID_RE, newCode, newTicketId } from '../../src/modules/purchases/codes.js';

test('F03-A2 (R09): o código tem 8 caracteres de A–Z (sem I e O) e 2–9; o id é tkt_ + 8', () => {
  for (let i = 0; i < 2000; i++) {
    const code = newCode();
    assert.equal(code.length, 8);
    assert.match(code, CODE_RE);
    assert.match(code, /^[A-Z2-9]{8}$/);
    assert.doesNotMatch(code, /[IO01]/);
    assert.match(newTicketId(), TICKET_ID_RE);
  }
});

test('F03-A2 (R09): códigos e ids gerados em massa não colidem na prática', () => {
  const codes = new Set();
  const ids = new Set();
  for (let i = 0; i < 20000; i++) {
    codes.add(newCode());
    ids.add(newTicketId());
  }
  assert.equal(codes.size, 20000);
  assert.equal(ids.size, 20000);
});

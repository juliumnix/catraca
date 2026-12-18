import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hash, verify } from '../../src/modules/accounts/password.js';

test('F01-A1: hash tem o formato scrypt$sal$hash e não contém a senha', async () => {
  const h = await hash('Segredo#123');
  assert.match(h, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.ok(!h.includes('Segredo'));
});

test('F01-A1: sal aleatório, dois hashes da mesma senha diferem', async () => {
  assert.notEqual(await hash('Segredo#123'), await hash('Segredo#123'));
});

test('verify aceita a senha certa e recusa a errada e formatos inválidos', async () => {
  const h = await hash('Segredo#123');
  assert.equal(await verify('Segredo#123', h), true);
  assert.equal(await verify('segredo#123', h), false);
  assert.equal(await verify('', h), false);
  assert.equal(await verify('x', 'texto-puro'), false);
  assert.equal(await verify('x', 'scrypt$zz$zz'), false);
  assert.equal(await verify('x', null), false);
});

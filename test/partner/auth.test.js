import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { apiKeyMatches } from '../../src/modules/partner/auth.js';
import { api, buy, KEY, newEvent } from './util.js';

let t;
let event;
before(async () => {
  t = await setupTestApp();
  event = await newEvent(t, { capacity: 2 });
});
after(async () => {
  await t.close();
});

// As 3 rotas do contrato, cada uma com uma requisição válida (a chave é a única coisa que falta ou está errada).
const routes = () => [
  { name: 'GET /events', call: (c) => c.get('/api/partner/events') },
  { name: 'POST /events/:id/purchases', call: (c) => c.post(`/api/partner/events/${event.id}/purchases`, buy(event.id)) },
  { name: 'GET /tickets/:id', call: (c) => c.get('/api/partner/tickets/tkt_naoexiste') },
];

test('F05-A2 (F05-C02): sem X-Api-Key, as 3 rotas respondem 401 {"error":"unauthorized"}', async () => {
  const c = api(t, { key: null });
  for (const r of routes()) {
    const res = await r.call(c);
    assert.equal(res.statusCode, 401, r.name);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.deepEqual(c.json(res), { error: 'unauthorized' }, r.name);
  }
});

test('F05-A2 (F05-C02): com chave errada, as 3 rotas respondem 401 {"error":"unauthorized"}', async () => {
  for (const wrong of ['errada', 'catraca-partner-dev-ke', 'catraca-partner-dev-keyy', KEY.toUpperCase(), ` ${KEY}`, '']) {
    const c = api(t, { key: wrong });
    for (const r of routes()) {
      const res = await r.call(c);
      assert.equal(res.statusCode, 401, `${r.name} com chave ${JSON.stringify(wrong)}`);
      assert.deepEqual(c.json(res), { error: 'unauthorized' });
    }
  }
});

test('F05-A2 (F05-C02): a 401 vem antes de 422 e 404 (corpo inválido, JSON malformado, evento inexistente)', async () => {
  for (const key of [null, 'errada']) {
    const c = api(t, { key });
    const cases = [
      [`/api/partner/events/${event.id}/purchases`, {}],
      [`/api/partner/events/${event.id}/purchases`, '{"buyerEmail":'],
      ['/api/partner/events/evt_naoexiste/purchases', { buyerEmail: 'x', cardNumber: '123' }],
      ['/api/partner/events/evt_naoexiste/purchases', buy('x')],
    ];
    for (const [url, body] of cases) {
      const res = await c.post(url, body);
      assert.equal(res.statusCode, 401, `${url} ${JSON.stringify(body)}`);
      assert.deepEqual(c.json(res), { error: 'unauthorized' });
    }
    // POST sem corpo e com tipo de conteúdo que o Fastify não conhece também ficam em 401
    assert.equal((await c.post(`/api/partner/events/${event.id}/purchases`, 'oi', { 'content-type': 'text/plain' })).statusCode, 401);
  }
});

test('F05-A2: a chave certa passa; a chave vem de config.partnerApiKey (PARTNER_API_KEY) e é lida a cada requisição', async () => {
  const c = api(t);
  assert.equal((await c.get('/api/partner/events')).statusCode, 200);
  assert.equal((await c.get('/api/partner/tickets/tkt_naoexiste')).statusCode, 404);

  const t2 = await setupTestApp({ config: { partnerApiKey: 'outra-chave-123' } });
  try {
    assert.equal((await api(t2, { key: KEY }).get('/api/partner/events')).statusCode, 401);
    assert.equal((await api(t2, { key: 'outra-chave-123' }).get('/api/partner/events')).statusCode, 200);
  } finally {
    await t2.close();
  }
});

test('F05-A2: chave configurada vazia nunca autentica (nem cabeçalho vazio)', async () => {
  assert.equal(apiKeyMatches('', ''), false);
  assert.equal(apiKeyMatches(undefined, ''), false);
  assert.equal(apiKeyMatches(KEY, KEY), true);
  assert.equal(apiKeyMatches(KEY, `${KEY}x`), false);
  assert.equal(apiKeyMatches(undefined, KEY), false);
  assert.equal(apiKeyMatches(['a'], 'a'), false);
});

test('F05-A2: rotas fora do prefixo /api/partner não pedem chave (a vitrine segue pública)', async () => {
  const res = await t.app.inject({ method: 'GET', url: '/health' });
  assert.equal(res.statusCode, 200);
  assert.equal((await t.app.inject({ method: 'GET', url: '/' })).statusCode, 200);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from '../helpers.js';
import { api, buy, KEY } from './util.js';

let t;
before(async () => {
  t = await setupTestApp();
});
after(async () => {
  await t.close();
});

// O padrão do Fastify (maxParamLength = 100) respondia 400 FST_ERR_MAX_PARAM_LENGTH antes de qualquer hook. Ids de 101, 500 e 5000
// caracteres têm de seguir o contrato: 401 sem chave (F05-C02), 422/404 na compra (F05-C04) e 404 na consulta (F05-C06).
const LENGTHS = [100, 101, 500, 5000];
const bothKinds = (n) => ['a'.repeat(n), `evt_${'a'.repeat(n - 4)}`]; // tamanho total = n

const countTickets = async () => (await t.db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n;

test('F05-A2 (F05-C02): id de rota longo sem chave ou com chave errada → 401 {"error":"unauthorized"} nas rotas parametrizadas', async () => {
  for (const key of [null, 'errada']) {
    const c = api(t, { key });
    for (const n of LENGTHS) {
      for (const id of bothKinds(n)) {
        const posts = [buy(id), {}, '{"buyerEmail":'];
        for (const body of posts) {
          const res = await c.post(`/api/partner/events/${id}/purchases`, body);
          assert.equal(res.statusCode, 401, `POST id de ${id.length} caracteres`);
          assert.deepEqual(c.json(res), { error: 'unauthorized' });
        }
        const get = await c.get(`/api/partner/tickets/${id}`);
        assert.equal(get.statusCode, 401, `GET id de ${id.length} caracteres`);
        assert.deepEqual(c.json(get), { error: 'unauthorized' });
      }
    }
  }
});

test('F05-A3 (F05-C04): com chave, id de evento longo: corpo inválido → 422 invalid_request; corpo válido → 404 event_not_available', async () => {
  const c = api(t);
  for (const n of LENGTHS) {
    for (const id of bothKinds(n)) {
      for (const body of [{}, { buyerEmail: 'x', cardNumber: '123' }, '{"buyerEmail":']) {
        const res = await c.post(`/api/partner/events/${id}/purchases`, body);
        assert.equal(res.statusCode, 422, `corpo inválido, id de ${id.length} caracteres`);
        assert.deepEqual(c.json(res), { error: 'invalid_request' });
      }
      const ok = await c.post(`/api/partner/events/${id}/purchases`, buy(id));
      assert.equal(ok.statusCode, 404, `corpo válido, id de ${id.length} caracteres`);
      assert.deepEqual(c.json(ok), { error: 'event_not_available' });
    }
  }
  assert.equal(await countTickets(), 0, 'nenhum ingresso criado');
});

test('F05-A5 (F05-C06): com chave, id de ingresso longo → 404 {"error":"ticket_not_found"}', async () => {
  const c = api(t);
  for (const n of LENGTHS) {
    for (const id of bothKinds(n)) {
      const res = await c.get(`/api/partner/tickets/${id}`);
      assert.equal(res.statusCode, 404, `id de ${id.length} caracteres`);
      assert.match(res.headers['content-type'], /application\/json/);
      assert.deepEqual(c.json(res), { error: 'ticket_not_found' });
    }
  }
});

test('F05-A2: rota ou método desconhecido sob /api/partner não quebra: sem chave 401, com chave 404 JSON', async () => {
  const unknown = [
    ['GET', '/api/partner/xyz'],
    ['GET', '/api/partner'],
    ['PUT', '/api/partner/events'],
    ['DELETE', '/api/partner/tickets/tkt_naoexiste'],
    ['GET', '/api/partner/events/evt_naoexiste/purchases'],
    ['POST', '/api/partner/tickets/tkt_naoexiste'],
  ];
  for (const [method, url] of unknown) {
    for (const key of [null, 'errada']) {
      const res = await t.app.inject({ method, url, headers: key ? { 'x-api-key': key } : {}, payload: method === 'GET' ? undefined : '{"x":' });
      assert.equal(res.statusCode, 401, `${method} ${url} sem chave válida`);
      assert.deepEqual(JSON.parse(res.body), { error: 'unauthorized' });
    }
    const res = await t.app.inject({ method, url, headers: { 'x-api-key': KEY } });
    assert.equal(res.statusCode, 404, `${method} ${url} com chave`);
    assert.deepEqual(JSON.parse(res.body), { error: 'not_found' });
  }
});

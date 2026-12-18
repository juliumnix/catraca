import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setupTestApp } from '../helpers.js';
import { sanitizeUrl } from '../../src/app.js';
import { KEY } from './util.js';

// Fuzz do caminho da URL por HTTP de verdade (socket cru): o roteador do Fastify responde ANTES de qualquer hook a caminhos
// com percent-encoding inválido (FST_ERR_BAD_URL), e o light-my-request normalizaria `..` e codificaria unicode, escondendo isso.
// Fora do alcance da aplicação: bytes não-ASCII crus na linha de requisição (400 do parser HTTP do Node, que nem chama o Fastify),
// espaço cru na URL e cabeçalhos/URL acima de ~16 KB (431/414 do Node). Unicode, aqui, vai percent-encoded (como curl e navegadores fazem).
// Esperado, para qualquer id: sem chave ou chave errada → 401; com chave → 422 (compra, corpo inválido), 404 event_not_available
// (compra, corpo válido) e 404 ticket_not_found (consulta). Nunca 400 nem 5xx do framework.
let t;
let port;
before(async () => {
  t = await setupTestApp();
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  port = t.app.server.address().port;
});
after(async () => {
  await t.close();
});

function raw({ method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? Buffer.alloc(0) : Buffer.from(body);
    const head = [`${method} ${path} HTTP/1.1`, 'Host: localhost', 'Connection: close', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
    if (body !== undefined) head.push('Content-Type: application/json', `Content-Length: ${payload.length}`);
    const sock = net.connect(port, '127.0.0.1', () => sock.write(Buffer.concat([Buffer.from(`${head.join('\r\n')}\r\n\r\n`, 'utf8'), payload])));
    const chunks = [];
    sock.on('data', (d) => chunks.push(d));
    sock.on('error', reject);
    sock.on('close', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const [headText, ...rest] = text.split('\r\n\r\n');
      const status = Number(headText.split(' ')[1]);
      const bodyText = rest.join('\r\n\r\n');
      // corpo pode vir em chunked: pega o trecho JSON
      const m = bodyText.match(/\{.*\}/s);
      let json;
      try {
        json = m ? JSON.parse(m[0]) : undefined;
      } catch {
        json = undefined;
      }
      resolve({ status, json, text });
    });
  });
}

const VALID = JSON.stringify({ buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' });
const INVALID = '{}';

// Ids hostis (a posição é o segmento do id em /events/{id}/purchases e /tickets/{id}).
const IDS = [
  '%zz', '%', '%2', '%ff', '%fe%ff', '%c0%af', '%00', '%2F', '%2f%2f', '%2e%2e', '..', '.', ';x=1', '%E2%82%AC', '%C3%A7%C3%A3o-%E2%82%AC', '%F0%9F%98%80',
  '%20', 'a%20b', '%25', '%25zz', '%%', '%%%', '%2%2', '%e2%82', '%F0%9F%92', '%ff%ff%ff', 'a%ffb', '%zz%zz', '%zz%41', '%41%zz',
  'evt_%zz', 'evt_aaaaaaaa%', 'evt_aaaaaaaa%ff', 'tkt_%', '%C3', '%C3%28', '%ED%A0%80', '%u0041', '%G0', '%0', '%-1', 'a'.repeat(5000),
  `${'%zz'.repeat(1000)}`, `evt_${'a'.repeat(5000)}%`, `${'%ff'.repeat(2000)}`,
];

const expectations = {
  purchaseValid: { body: VALID, withKey: [404, 'event_not_available'] },
  purchaseInvalid: { body: INVALID, withKey: [422, 'invalid_request'] },
};

test('F05-A2 (F05-C02): ids hostis × {sem chave, chave errada} × {compra válida, compra inválida, consulta} → sempre 401 unauthorized', async () => {
  for (const id of IDS) {
    for (const headers of [{}, { 'X-Api-Key': 'errada' }]) {
      for (const [label, req] of [
        ['compra válida', { method: 'POST', path: `/api/partner/events/${id}/purchases`, body: VALID }],
        ['compra inválida', { method: 'POST', path: `/api/partner/events/${id}/purchases`, body: INVALID }],
        ['compra com JSON malformado', { method: 'POST', path: `/api/partner/events/${id}/purchases`, body: '{"buyerEmail":' }],
        ['consulta', { method: 'GET', path: `/api/partner/tickets/${id}` }],
      ]) {
        const res = await raw({ ...req, headers });
        const what = `${label}, id ${JSON.stringify(id.slice(0, 40))}(${id.length}), chave ${headers['X-Api-Key'] ?? 'ausente'}`;
        assert.equal(res.status, 401, what);
        assert.deepEqual(res.json, { error: 'unauthorized' }, what);
      }
    }
  }
});

test('F05-A3, F05-A5 (F05-C04, F05-C06): ids hostis com chave certa → compra 422/404 e consulta 404 ticket_not_found, nunca 400 nem 5xx', async () => {
  const before = (await t.db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n;
  const headers = { 'X-Api-Key': KEY };
  for (const id of IDS) {
    const what = `id ${JSON.stringify(id.slice(0, 40))}(${id.length})`;
    for (const [label, { body, withKey: [status, error] }] of Object.entries(expectations)) {
      const res = await raw({ method: 'POST', path: `/api/partner/events/${id}/purchases`, body, headers });
      assert.equal(res.status, status, `${label}, ${what}`);
      assert.deepEqual(res.json, { error }, `${label}, ${what}`);
    }
    const malformed = await raw({ method: 'POST', path: `/api/partner/events/${id}/purchases`, body: '{"buyerEmail":', headers });
    assert.equal(malformed.status, 422, `JSON malformado, ${what}`);
    const get = await raw({ method: 'GET', path: `/api/partner/tickets/${id}`, headers });
    assert.equal(get.status, 404, `consulta, ${what}`);
    assert.deepEqual(get.json, { error: 'ticket_not_found' }, `consulta, ${what}`);
  }
  assert.equal((await t.db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n, before, 'nenhum ingresso criado');
});

test('F05-A2: caminhos com barra literal ou segmento vazio mudam a rota: 401 sem chave e 404 JSON com chave (nunca 400/5xx)', async () => {
  const paths = [
    ['POST', '/api/partner/events///purchases'],
    ['POST', '/api/partner/events//purchases'],
    ['GET', '/api/partner/tickets//'],
    ['GET', '/api/partner/tickets///'],
    ['GET', '/api/partner/tickets/a/b'],
    ['GET', '/api/partner/tickets/%zz/%zz'],
    ['POST', '/api/partner/events/%zz/purchases/%zz'],
    ['GET', '/api/partner/%zz'],
    ['GET', '/api/partner/events/%zz'],
    ['GET', '/api/partner/..'],
    ['GET', '/api/partner/tickets/../events'],
  ];
  for (const [method, path] of paths) {
    for (const headers of [{}, { 'X-Api-Key': 'errada' }]) {
      const res = await raw({ method, path, headers, body: method === 'POST' ? VALID : undefined });
      assert.equal(res.status, 401, `${method} ${path} sem chave válida`);
      assert.deepEqual(res.json, { error: 'unauthorized' });
    }
    const ok = await raw({ method, path, headers: { 'X-Api-Key': KEY }, body: method === 'POST' ? VALID : undefined });
    assert.ok([200, 404].includes(ok.status), `${method} ${path} com chave: ${ok.status}`);
  }
});

test('F05-A2: a query string não é tocada e não quebra nada (%zz na query)', async () => {
  for (const q of ['?x=%zz', '?%', '?a=%ff&b=%2', '?']) {
    assert.equal((await raw({ path: `/api/partner/tickets/tkt_naoexiste${q}` })).status, 401);
    const res = await raw({ path: `/api/partner/tickets/tkt_naoexiste${q}`, headers: { 'X-Api-Key': KEY } });
    assert.equal(res.status, 404, q);
    assert.deepEqual(res.json, { error: 'ticket_not_found' });
    assert.equal((await raw({ path: `/api/partner/events${q}`, headers: { 'X-Api-Key': KEY } })).status, 200, q);
  }
});

test('o saneamento vale para o resto do produto: caminho inválido fora da API é 404 normal, e a vitrine e o health seguem', async () => {
  assert.equal((await raw({ path: '/%zz' })).status, 404);
  assert.equal((await raw({ path: '/events/%ff' })).status, 404);
  assert.equal((await raw({ path: '/health' })).status, 200);
  assert.equal((await raw({ path: '/' })).status, 200);
  assert.equal((await raw({ path: '/events/%65vt_naoexiste' })).status, 404); // %65 = "e" continua decodificado
});

test('sanitizeUrl: só o pathname é tocado e só o que não decodifica', () => {
  const cases = [
    ['/a/%zz', '/a/%25zz'],
    ['/a/%', '/a/%25'],
    ['/a/%2', '/a/%252'],
    ['/a/%ff', '/a/%25ff'],
    ['/a/%fe%ff', '/a/%25fe%25ff'],
    ['/a/%c0%af', '/a/%25c0%25af'],
    ['/a/%E2%82%AC', '/a/%E2%82%AC'],
    ['/a/%E2%82', '/a/%25E2%2582'],
    ['/a/%25zz', '/a/%25zz'],
    ['/a/%2F%2e%2e', '/a/%2F%2e%2e'],
    ['/a/%41%zz', '/a/%41%25zz'],
    ['/a/b?x=%zz&y=%', '/a/b?x=%zz&y='.concat('%')],
    ['/a/%zz?x=%zz', '/a/%25zz?x=%zz'],
    ['/a/b', '/a/b'],
    ['/a/ção', '/a/ção'],
    ['/a/%C3%A7%zz', '/a/%C3%A7%25zz'],
  ];
  for (const [input, expected] of cases) assert.equal(sanitizeUrl(input), expected, input);
});

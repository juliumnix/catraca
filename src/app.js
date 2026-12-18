import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import cookie from '@fastify/cookie';

const modulesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'modules');

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Layout mínimo até o F01 (accounts) substituir por um com navegação.
function defaultLayout({ title, body }) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)} · Catraca</title></head><body>${body}</body></html>`;
}

// Descobre src/modules/*/index.js em ordem alfabética: adicionar uma feature não edita arquivo compartilhado.
export async function loadModules() {
  if (!fs.existsSync(modulesDir)) return [];
  const names = fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(modulesDir, d.name, 'index.js')))
    .map((d) => d.name)
    .sort();
  const modules = [];
  for (const name of names) {
    const mod = await import(pathToFileURL(path.join(modulesDir, name, 'index.js')).href);
    modules.push({ name, ...(mod.default ?? mod) });
  }
  return modules;
}

export async function buildApp({ config, db, logger = false }) {
  // maxParamLength: o padrão do Fastify (100) faz o roteador responder FST_ERR_MAX_PARAM_LENGTH antes de qualquer hook, o que
  // quebraria o contrato da API de parceiros (401 sem chave; 404 com id longo). 32768 supera o limite de cabeçalhos do Node
  // (16 KB), então nenhum id de rota aceito pelo servidor cai nesse erro; o id longo chega ao handler e vira 404/422 normal.
  const app = Fastify({ logger, routerOptions: { maxParamLength: 32768 } });
  await app.register(formbody);
  await app.register(cookie);

  const ticketCreatedFns = [];
  const ctx = {
    db,
    config,
    services: {},
    ui: { layout: defaultLayout, managementSections: [], escapeHtml },
    hooks: {
      onTicketCreated: (fn) => ticketCreatedFns.push(fn),
      // Chamado pelo F03 depois do commit da compra; o erro de um assinante não derruba a compra.
      emitTicketCreated: async (payload) => {
        for (const fn of ticketCreatedFns) {
          try {
            await fn(payload);
          } catch (err) {
            app.log.error({ err }, 'assinante de onTicketCreated falhou');
          }
        }
      },
    },
  };
  app.decorate('ctx', ctx);
  app.get('/health', async () => ({ status: 'ok' })); // parte do harness: o healthcheck do compose usa

  const modules = await loadModules();
  for (const m of modules) await m.register?.(app, ctx);
  app.addHook('onClose', async () => {
    for (const m of modules) await m.stop?.(ctx);
  });
  return { app, ctx, modules };
}

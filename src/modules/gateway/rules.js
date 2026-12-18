// Regras do gateway simulado (R08): o desfecho e a faixa de atraso saem do FINAL DE 4 DÍGITOS do cartão (os 4 últimos).
//   0001 aprova em 2–5 s · 0002 recusa em 2–5 s · 0003 aprova em 30–40 s · 0004 recusa em 30–40 s · QUALQUER outro final recusa em 2–5 s
//   (ex.: 1111, 0011, 0013, 4444, 0000 e 9999 recusam rápido).
const FAST = { minMs: 2_000, maxMs: 5_000 };
const SLOW = { minMs: 30_000, maxMs: 40_000 };

const BY_LAST_4 = {
  '0001': { outcome: 'approved', ...FAST },
  '0002': { outcome: 'declined', ...FAST },
  '0003': { outcome: 'approved', ...SLOW },
  '0004': { outcome: 'declined', ...SLOW },
};
const DEFAULT = { outcome: 'declined', ...FAST };

// Função pura: só os 4 últimos caracteres do cartão são lidos; nada do número é guardado nem devolvido.
export function outcomeFor(cardNumber) {
  const last4 = typeof cardNumber === 'string' ? cardNumber.slice(-4) : '';
  const rule = Object.hasOwn(BY_LAST_4, last4) ? BY_LAST_4[last4] : undefined;
  return { ...(rule ?? DEFAULT) };
}

// Sorteia uniformemente em [minMs, maxMs] e multiplica por GATEWAY_DELAY_SCALE (F04-A4). `random` é injetável nos testes.
export function pickDelayMs({ minMs, maxMs }, scale = 1, random = Math.random) {
  const factor = Number.isFinite(scale) && scale >= 0 ? scale : 1;
  const base = minMs + random() * (maxMs - minMs);
  return Math.max(0, Math.round(base * factor));
}

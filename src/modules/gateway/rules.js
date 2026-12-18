// Regras do gateway simulado (R08): o desfecho e a faixa de atraso saem do ÚLTIMO dígito do cartão.
//   0001 aprova em 2–5 s · 0002 recusa em 2–5 s · 0003 aprova em 30–40 s · 0004 recusa em 30–40 s · outro recusa em 2–5 s.
const FAST = { minMs: 2_000, maxMs: 5_000 };
const SLOW = { minMs: 30_000, maxMs: 40_000 };

const BY_LAST_DIGIT = {
  1: { outcome: 'approved', ...FAST },
  2: { outcome: 'declined', ...FAST },
  3: { outcome: 'approved', ...SLOW },
  4: { outcome: 'declined', ...SLOW },
};
const DEFAULT = { outcome: 'declined', ...FAST };

// Função pura: só o último caractere do cartão é lido; nada do número é guardado nem devolvido.
export function outcomeFor(cardNumber) {
  const last = typeof cardNumber === 'string' ? cardNumber.slice(-1) : '';
  const rule = /^[0-9]$/.test(last) ? BY_LAST_DIGIT[Number(last)] : undefined;
  return { ...(rule ?? DEFAULT) };
}

// Sorteia uniformemente em [minMs, maxMs] e multiplica por GATEWAY_DELAY_SCALE (F04-A4). `random` é injetável nos testes.
export function pickDelayMs({ minMs, maxMs }, scale = 1, random = Math.random) {
  const factor = Number.isFinite(scale) && scale >= 0 ? scale : 1;
  const base = minMs + random() * (maxMs - minMs);
  return Math.max(0, Math.round(base * factor));
}

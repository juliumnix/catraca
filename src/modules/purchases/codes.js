import crypto from 'node:crypto';

// R09: código do ingresso, usado no check-in. 8 caracteres sem os ambíguos (I, O, 0, 1).
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
export const TICKET_ID_RE = /^tkt_[0-9a-z]{8}$/;

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function pick(alphabet, length) {
  let s = '';
  for (let i = 0; i < length; i++) s += alphabet[crypto.randomInt(alphabet.length)]; // sem viés de módulo
  return s;
}

export const newTicketId = () => `tkt_${pick(ID_ALPHABET, 8)}`;
export const newCode = () => pick(CODE_ALPHABET, 8);

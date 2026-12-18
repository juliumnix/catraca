import crypto from 'node:crypto';

// Formato: scrypt$<salt-hex>$<hash-hex>. Sal aleatório por senha; comparação em tempo constante.
const KEY_LEN = 64;
const SALT_LEN = 16;

const scrypt = (password, salt) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LEN, (err, key) => (err ? reject(err) : resolve(key)));
  });

export async function hash(password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const key = await scrypt(String(password), salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verify(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, saltHex, hashHex, ...rest] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex || rest.length) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== KEY_LEN) return false;
  const actual = await scrypt(String(password), Buffer.from(saltHex, 'hex'));
  return crypto.timingSafeEqual(actual, expected);
}

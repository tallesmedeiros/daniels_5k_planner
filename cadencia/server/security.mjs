import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);

export const randomToken = () => randomBytes(32).toString('base64url');
export const digest = text => createHash('sha256').update(String(text)).digest('hex');
export function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function validPassword(password) {
  return typeof password === 'string' && password.length >= 12 && password.length <= 200;
}
export async function hashPassword(password) {
  if (!validPassword(password)) throw Object.assign(Error('Use uma senha de 12 a 200 caracteres.'), {status: 422});
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt}$${hash.toString('hex')}`;
}
export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 200 || typeof encoded !== 'string') return false;
  const [algorithm, n, r, p, salt, target] = encoded.split('$');
  if (algorithm !== 'scrypt' || n !== '32768' || r !== '8' || p !== '1' || !/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{128}$/.test(target || '')) return false;
  const derived = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return safeEqual(derived.toString('hex'), target);
}
export function emailAddress(value) {
  if (typeof value !== 'string') throw Object.assign(Error('Informe um endereço de e-mail válido.'), {status:422});
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(Error('Informe um endereço de e-mail válido.'), {status:422});
  return email;
}
export function personName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) throw Object.assign(Error('Informe um nome de 1 a 100 caracteres.'), {status:422});
  return value.trim();
}
export function cookieValue(req, name) {
  const pairs = (req.headers.cookie || '').split(';');
  for (const pair of pairs) {
    const split = pair.indexOf('=');
    if (split >= 0 && pair.slice(0, split).trim() === name) return pair.slice(split + 1).trim();
  }
  return null;
}

import { randomToken, digest } from './security.mjs';

export async function issuePasswordReset(pool, { origin, userId, deliveryMethod }) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await pool.query('INSERT INTO password_resets(token_hash,user_id,expires_at,delivery_method) VALUES($1,$2,$3,$4)',
    [digest(token), userId, expiresAt, deliveryMethod]);
  return `${origin}/?reset=${token}`;
}

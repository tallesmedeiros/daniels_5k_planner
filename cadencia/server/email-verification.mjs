import { randomToken, digest } from './security.mjs';

export const emailProofRequired = 'Confirme o e-mail da sua conta para vincular um treinador e consultar convites.';
const unavailable = 'A confirmação por e-mail está indisponível. Procure o suporte da instalação.';
const fail = (status, message) => Object.assign(Error(message), { status });
const invalid = () => fail(400, 'Confirmação inválida ou expirada. Entre na conta correta ou peça um novo e-mail.');

export function installEmailVerification(app, { pool, config, mailer, authenticated, csrf, limit, rateLimit, asyncRoute, validToken }) {
  app.post('/api/auth/request-email-verification', authenticated, csrf, limit('email-proof-request', 20), asyncRoute(async (req, res) => {
    if (req.user.email_verified_at) return res.json({ ok:true, emailVerified:true, message:'Seu e-mail já está confirmado.' });
    if (!mailer) throw fail(503, unavailable);
    await rateLimit(`email-proof-user:${req.user.id}`, 4);
    const token = randomToken();
    const { id, email } = req.user;
    await pool.query('INSERT INTO email_verifications(token_hash,user_id,email,expires_at) VALUES($1,$2,$3,$4)',
      [digest(token), id, email, new Date(Date.now() + 60 * 60 * 1000)]);
    try {
      await mailer.sendMail({ from:config.smtp.from, to:email, subject:'Confirme seu e-mail — Cadência',
        text:`Confirme o endereço de e-mail da sua conta Cadência. Abra o link e entre na mesma conta para confirmar.\n\n${config.origin}/?verify-email=${token}\n\nO link vale por uma hora. Se você não solicitou a confirmação, ignore esta mensagem.` });
    } catch {
      console.error('Falha no envio de confirmação de e-mail.');
      throw fail(503, unavailable);
    }
    res.json({ ok:true, emailVerified:false, message:'Confira a caixa de entrada do e-mail cadastrado para confirmar seu endereço.' });
  }));

  app.post('/api/auth/confirm-email', authenticated, csrf, limit('email-proof-confirm', 30), asyncRoute(async (req, res) => {
    const token = req.body?.token;
    if (!validToken(token)) throw invalid();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows:[account] } = await client.query('SELECT id,email,email_verified_at FROM users WHERE id=$1 AND active=TRUE FOR UPDATE', [req.user.id]);
      if (!account || account.email_verified_at) throw invalid();
      const tokenHash = digest(token);
      const now = new Date();
      const result = await client.query(`UPDATE email_verifications SET used_at=$1
        WHERE token_hash=$2 AND user_id=$3 AND email=$4 AND expires_at>$1 AND used_at IS NULL RETURNING user_id`,
        [now, tokenHash, account.id, account.email]);
      if (!result.rowCount) throw invalid();
      await client.query('UPDATE users SET email_verified_at=$1 WHERE id=$2', [now, account.id]);
      await client.query('DELETE FROM email_verifications WHERE user_id=$1 AND used_at IS NULL', [account.id]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    res.json({ ok:true, emailVerified:true });
  }));
}

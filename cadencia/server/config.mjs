export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const rawOrigin = env.APP_ORIGIN || env.RENDER_EXTERNAL_URL || (!production ? 'http://localhost:3000' : '');
  let origin;
  try {
    const url = new URL(rawOrigin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw Error();
    if (production && url.protocol !== 'https:') throw Error();
    origin = url.origin;
  } catch {
    throw Error('Configure APP_ORIGIN com a origem completa do site, sem caminho (HTTPS em produção).');
  }
  const sslMode = env.DATABASE_SSL || 'disable';
  if (!['disable', 'require'].includes(sslMode)) throw Error('DATABASE_SSL deve ser disable ou require.');
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PORT inválida.');
  return {
    origin, production, port,
    databaseUrl: env.DATABASE_URL,
    databaseSsl: sslMode,
    trustProxy: production ? 1 : false,
    sessionDays: 7,
    adminEmail: env.ADMIN_EMAIL,
    adminName: env.ADMIN_NAME || 'Treinador',
    adminPassword: env.ADMIN_PASSWORD,
    smtp: env.SMTP_HOST && env.SMTP_FROM ? {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: env.SMTP_SECURE === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD || '' } : undefined,
      from: env.SMTP_FROM,
    } : null,
  };
}

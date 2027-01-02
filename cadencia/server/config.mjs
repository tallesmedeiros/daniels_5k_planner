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
  const flag = name => {
    if (env[name] !== undefined && env[name] !== '' && !['true','false'].includes(env[name])) throw Error(`${name} deve ser true ou false.`);
    return env[name] === 'true';
  };
  const tokenKey = env.STRAVA_TOKEN_KEY || '';
  if (tokenKey && !/^[a-f0-9]{64}$/i.test(tokenKey)) throw Error('STRAVA_TOKEN_KEY deve conter 64 caracteres hexadecimais.');
  const webhookToken = env.STRAVA_WEBHOOK_TOKEN || '', verifyToken = env.STRAVA_VERIFY_TOKEN || '';
  if ([webhookToken,verifyToken].some(value => value && !/^[A-Za-z0-9_-]{43,128}$/.test(value))) throw Error('Os tokens de webhook Strava devem ter de 43 a 128 caracteres seguros aleatórios.');
  const clientId = env.STRAVA_CLIENT_ID || '', subscriptionId = env.STRAVA_SUBSCRIPTION_ID || '';
  if ([clientId,subscriptionId].some(value => value && !/^\d{1,20}$/.test(value))) throw Error('Os identificadores Strava devem ser numéricos.');
  const deviceConfig=provider=>{
    const prefix=provider.toUpperCase(),key=env[prefix+'_TOKEN_KEY']||'',webhook=env[prefix+'_WEBHOOK_TOKEN']||'';
    if(key&&!/^[a-f0-9]{64}$/i.test(key))throw Error(`${prefix}_TOKEN_KEY deve conter 64 caracteres hexadecimais.`);
    if(webhook&&!/^[A-Za-z0-9_-]{43,128}$/.test(webhook))throw Error(`${prefix}_WEBHOOK_TOKEN deve conter de 43 a 128 caracteres seguros.`);
    return {enabled:flag(prefix+'_ENABLED'),clientId:env[prefix+'_CLIENT_ID']||'',clientSecret:env[prefix+'_CLIENT_SECRET']||'',tokenKey:key,webhookToken:webhook,webhookSecret:env[prefix+'_WEBHOOK_SECRET']||''};
  };
  const intervalsKey = env.INTERVALS_TOKEN_KEY || '';
  if (intervalsKey && !/^[a-f0-9]{64}$/i.test(intervalsKey)) throw Error('INTERVALS_TOKEN_KEY deve conter 64 caracteres hexadecimais.');
  const runnerProfileModel = env.RUNNER_PROFILE_MODEL || 'claude-opus-5-6';
  if (!/^claude-[a-z0-9.-]{1,60}$/.test(runnerProfileModel)) throw Error('RUNNER_PROFILE_MODEL deve ser um identificador de modelo Claude, como claude-opus-5-6.');
  let crefVerification = null;
  if (env.CREF_VERIFICATION_API_URL) {
    try {
      const url = new URL(env.CREF_VERIFICATION_API_URL);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error();
      crefVerification = { url:url.href, token:env.CREF_VERIFICATION_API_TOKEN || '' };
    } catch { throw Error('CREF_VERIFICATION_API_URL deve ser HTTPS e sem credenciais na URL.'); }
  }
  return {
    origin, production, port, crefVerification,
    databaseUrl: env.DATABASE_URL,
    databaseSsl: sslMode,
    trustProxy: production ? 1 : false,
    sessionDays: 7,
    adminEmail: env.ADMIN_EMAIL,
    adminName: env.ADMIN_NAME || 'Treinador',
    adminPassword: env.ADMIN_PASSWORD,
    polar:deviceConfig('polar'),
    garmin:deviceConfig('garmin'),
    intervals: {
      enabled: flag('INTERVALS_ENABLED'),
      clientId: env.INTERVALS_CLIENT_ID || '', clientSecret: env.INTERVALS_CLIENT_SECRET || '', tokenKey: intervalsKey,
      // Optional: defaults to APP_ORIGIN + /api/integrations/intervals/callback; must match the registered URI exactly.
      redirectUri: env.INTERVALS_REDIRECT_URI || '',
      webhookSecret: env.INTERVALS_WEBHOOK_SECRET || '',
      // Background work (initial import, webhooks and daily fallback polling); on unless set to false.
      syncEnabled: env.INTERVALS_SYNC_ENABLED === undefined || env.INTERVALS_SYNC_ENABLED === '' ? true : flag('INTERVALS_SYNC_ENABLED'),
      privacyUrl: env.INTERVALS_PRIVACY_URL || '', contactEmail: env.INTERVALS_CONTACT_EMAIL || '',
    },
    runnerProfile: {
      enabled: flag('RUNNER_PROFILE_LLM_ENABLED'), apiKey: env.ANTHROPIC_API_KEY || '', model: runnerProfileModel,
    },
    strava: {
      enabled: flag('STRAVA_ENABLED'), usageApproved: flag('STRAVA_USAGE_APPROVED'),
      clientId, clientSecret: env.STRAVA_CLIENT_SECRET || '', tokenKey,
      webhookToken, verifyToken, subscriptionId,
      apiBase: 'https://www.strava.com/api/v3', workerIntervalMs: 5000,
    },
    smtp: env.SMTP_HOST && env.SMTP_FROM ? {
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT || 587),
      secure: env.SMTP_SECURE === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD || '' } : undefined,
      from: env.SMTP_FROM,
    } : null,
  };
}

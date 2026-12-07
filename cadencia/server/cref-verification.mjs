import { CREF_LOOKUP } from '../public/coach-credentials.mjs';

const normalizedName = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();

export function normalizeCref(value, region) {
  if (typeof value !== 'string' || value.length > 35) return null;
  const stripped = value.trim().toUpperCase().replace(/^CREF\s*/, '').replace(/\s+/g, '');
  const match = stripped.match(/^(\d{1,9})(?:-?([A-Z]{1,2}))?(?:\/([A-Z]{2}))?$/);
  if (!match || !Number(match[1]) || (match[3] && match[3] !== region)) return null;
  const number = String(Number(match[1])).padStart(6, '0');
  return match[2] ? `${number}-${match[2]}` : number;
}

// The optional endpoint is supplied by the operator for an authorized source.
// Only an exact identity and an explicit regular status count as confirmation.
export async function verifyCref(config, identity, fetchImpl = globalThis.fetch) {
  if (!config?.url) return null;
  const checkedAt = new Date().toISOString();
  const evidence = result => ({ method:'official_api', result, checkedAt, source:CREF_LOOKUP });
  try {
    const headers = { 'Content-Type':'application/json', Accept:'application/json' };
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    const response = await fetchImpl(config.url, { method:'POST', headers, body:JSON.stringify(identity), redirect:'error', signal:AbortSignal.timeout(4500) });
    if (!response.ok || Number(response.headers.get('content-length')) > 16384) return evidence('unavailable');
    const reader = response.body?.getReader();
    if (!reader) return evidence('unavailable');
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) { await reader.cancel(); return evidence('unavailable'); }
      chunks.push(value);
    }
    const record = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (record?.status === 'not_found') return evidence('not_found');
    const sameRegistration = record?.region === identity.region && normalizeCref(record.registration, record.region) === identity.registration;
    if (!sameRegistration || normalizedName(record.name) !== normalizedName(identity.name)) return evidence('mismatch');
    if (record.status === 'regular') return evidence('regular');
    return evidence(record.status === 'irregular' ? 'irregular' : 'unavailable');
  } catch {
    return evidence('unavailable');
  }
}

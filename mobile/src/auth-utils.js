export const CALLBACK_SCHEME = 'com.mazesta.astral:';
export const CALLBACK_HOST = 'auth';
export const CALLBACK_PATH = '/callback';

export function parseAuthCallback(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ''));
  } catch (_) {
    return { kind: 'ignore' };
  }

  if (
    url.protocol !== CALLBACK_SCHEME ||
    url.hostname !== CALLBACK_HOST ||
    (url.pathname !== CALLBACK_PATH && url.pathname !== CALLBACK_PATH + '/')
  ) {
    return { kind: 'ignore' };
  }

  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const get = name => hash.has(name) ? (hash.get(name) || '') : (url.searchParams.get(name) || '');
  const error = get('error') || get('error_code');
  if (error) {
    return { kind: 'error', message: get('error_description') || error };
  }

  const accessToken = get('access_token');
  const refreshToken = get('refresh_token');
  if (accessToken || refreshToken) {
    if (!accessToken || !refreshToken) throw new Error('invalid_link');
    return {
      kind: 'tokens',
      tokens: {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: get('expires_in') || '3600'
      }
    };
  }

  const tokenHash = get('token_hash');
  if (tokenHash) {
    return {
      kind: 'token_hash',
      token_hash: tokenHash,
      type: get('type') || 'email'
    };
  }

  throw new Error('invalid_link');
}

export function isSubscriptionActive(row, now = Date.now()) {
  if (!row || String(row.status || '').toLowerCase() !== 'active' || row.revoked_at) return false;

  if (row.starts_at) {
    const start = Date.parse(row.starts_at);
    if (!Number.isFinite(start) || start > now) return false;
  }

  if (row.expires_at) {
    const expiry = Date.parse(row.expires_at);
    if (!Number.isFinite(expiry) || expiry <= now) return false;
  }

  return true;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthCallback, isSubscriptionActive } from '../src/auth-utils.js';

test('accepts Android auth callback with session tokens in the URL fragment', () => {
  const result = parseAuthCallback(
    'com.mazesta.astral://auth/callback#access_token=access-123&refresh_token=refresh-456&expires_in=3600'
  );
  assert.equal(result.kind, 'tokens');
  assert.equal(result.tokens.access_token, 'access-123');
  assert.equal(result.tokens.refresh_token, 'refresh-456');
  assert.equal(result.tokens.expires_in, '3600');
});

test('accepts token hash callback with explicit verification type', () => {
  const result = parseAuthCallback(
    'com.mazesta.astral://auth/callback?token_hash=hash-123&type=magiclink'
  );
  assert.equal(result.kind, 'token_hash');
  assert.equal(result.token_hash, 'hash-123');
  assert.equal(result.type, 'magiclink');
});

test('reports provider callback errors without treating the URL as a session', () => {
  const result = parseAuthCallback(
    'com.mazesta.astral://auth/callback#error=access_denied&error_code=otp_expired&error_description=Link%20expired'
  );
  assert.equal(result.kind, 'error');
  assert.equal(result.message, 'Link expired');
});

test('ignores URLs that do not exactly match the MAZESTA callback', () => {
  assert.deepEqual(parseAuthCallback('https://example.com/callback#access_token=x'), { kind: 'ignore' });
  assert.deepEqual(parseAuthCallback('com.mazesta.astral://auth/callback.evil#access_token=x'), { kind: 'ignore' });
  assert.deepEqual(parseAuthCallback('com.mazesta.astral://other/callback#access_token=x'), { kind: 'ignore' });
  assert.deepEqual(parseAuthCallback('com.mazesta.astral://auth/callback.evil#access_token=x'), { kind: 'ignore' });
});

test('rejects incomplete or empty callbacks', () => {
  assert.throws(() => parseAuthCallback('com.mazesta.astral://auth/callback#access_token=only-one'), /invalid_link/);
  assert.throws(() => parseAuthCallback('com.mazesta.astral://auth/callback'), /invalid_link/);
});

test('subscription is active only between its start and expiry and when not revoked', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(isSubscriptionActive({status:'active',starts_at:'2026-12-20T11:00:00Z',expires_at:'2026-12-21T11:00:00Z'}, now), true);
  assert.equal(isSubscriptionActive({status:'active',starts_at:'2026-12-20T13:00:00Z'}, now), false);
  assert.equal(isSubscriptionActive({status:'active',expires_at:'2026-12-20T12:00:00Z'}, now), false);
  assert.equal(isSubscriptionActive({status:'active',revoked_at:'2026-12-20T11:30:00Z'}, now), false);
  assert.equal(isSubscriptionActive({status:'suspended'}, now), false);
  assert.equal(isSubscriptionActive(null, now), false);
});

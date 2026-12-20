import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_LINK_COOLDOWN_MS,
  EMAIL_LINK_MAX_ATTEMPTS,
  EMAIL_LINK_WINDOW_MS,
  formatEmailLinkWait,
  getEmailLinkLimitState,
  recordEmailLinkAttempt,
} from '../../mazesta/email-link-limit.js';

test('allows three email link attempts per address in one hour', () => {
  const start = 1_800_000_000_000;
  let attempts = [];
  for (let count = 0; count < EMAIL_LINK_MAX_ATTEMPTS; count += 1) {
    const now = start + count * EMAIL_LINK_COOLDOWN_MS;
    assert.equal(getEmailLinkLimitState(attempts, now).canSend, true);
    attempts = recordEmailLinkAttempt(attempts, now);
  }
  const state = getEmailLinkLimitState(attempts, start + 3 * EMAIL_LINK_COOLDOWN_MS);
  assert.equal(state.canSend, false);
  assert.equal(state.reason, 'hourly_limit');
  assert.equal(state.remaining, 0);
});

test('enforces a 60-second cooldown between attempts', () => {
  const start = 1_800_000_000_000;
  const attempts = [start];
  const early = getEmailLinkLimitState(attempts, start + EMAIL_LINK_COOLDOWN_MS - 1);
  assert.equal(early.canSend, false);
  assert.equal(early.reason, 'cooldown');
  assert.equal(getEmailLinkLimitState(attempts, start + EMAIL_LINK_COOLDOWN_MS).canSend, true);
});

test('expires old attempts after the one-hour window', () => {
  const start = 1_800_000_000_000;
  const attempts = [start, start + 60_000, start + 120_000];
  const state = getEmailLinkLimitState(attempts, start + 120_000 + EMAIL_LINK_WINDOW_MS + 1);
  assert.equal(state.canSend, true);
  assert.equal(state.remaining, EMAIL_LINK_MAX_ATTEMPTS);
  assert.deepEqual(state.attempts, []);
});

test('formats cooldown feedback in Persian', () => {
  assert.equal(formatEmailLinkWait(1), 'کمتر از یک دقیقه');
  assert.equal(formatEmailLinkWait(61_000), '2 دقیقه');
});

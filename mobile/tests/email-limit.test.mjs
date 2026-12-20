import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_LINK_COOLDOWN_MS,
  EMAIL_LINK_MAX_ATTEMPTS,
  EMAIL_LINK_WINDOW_MS,
  getEmailLinkLimitState,
  recordEmailLinkAttempt,
} from '../src/email-limit.js';

test('mobile permits three sign-in email requests per hour and applies cooldown', () => {
  const start = 1_800_000_000_000;
  let attempts = [];
  for (let count = 0; count < EMAIL_LINK_MAX_ATTEMPTS; count += 1) {
    const now = start + count * EMAIL_LINK_COOLDOWN_MS;
    assert.equal(getEmailLinkLimitState(attempts, now).canSend, true);
    attempts = recordEmailLinkAttempt(attempts, now);
  }
  assert.equal(getEmailLinkLimitState(attempts, start + 3 * EMAIL_LINK_COOLDOWN_MS).reason, 'hourly_limit');
  assert.equal(getEmailLinkLimitState([start], start + 1).reason, 'cooldown');
  assert.equal(getEmailLinkLimitState(attempts, start + 2 * EMAIL_LINK_COOLDOWN_MS + EMAIL_LINK_WINDOW_MS + 1).canSend, true);
});

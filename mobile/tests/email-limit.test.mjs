import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_LINK_COOLDOWN_MS,
  EMAIL_LINK_WINDOW_MS,
  getEmailLinkLimitState,
  recordEmailLinkAttempt,
} from '../src/email-limit.js';

test('email link requests use a 60-second anti-burst cooldown without an extra 3-per-hour client lockout', () => {
  const start = 1_800_000_000_000;
  let attempts = [];
  for (let count = 0; count < 6; count += 1) {
    const now = start + count * EMAIL_LINK_COOLDOWN_MS;
    assert.equal(getEmailLinkLimitState(attempts, now).canSend, true);
    attempts = recordEmailLinkAttempt(attempts, now);
    assert.equal(attempts.length, count + 1);
  }
  assert.equal(getEmailLinkLimitState(attempts, start + 5 * EMAIL_LINK_COOLDOWN_MS + 1).canSend, false);
  assert.equal(getEmailLinkLimitState(attempts, start + 6 * EMAIL_LINK_COOLDOWN_MS).canSend, true);
  assert.equal(getEmailLinkLimitState([start], start + 1).reason, 'cooldown');
  assert.equal(getEmailLinkLimitState(attempts, start + EMAIL_LINK_WINDOW_MS + 1).canSend, true);
});

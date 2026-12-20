export const EMAIL_LINK_MAX_ATTEMPTS = 3;
export const EMAIL_LINK_WINDOW_MS = 60 * 60 * 1000;
export const EMAIL_LINK_COOLDOWN_MS = 60 * 1000;

export function cleanEmailLinkAttempts(value, now = Date.now()) {
  if (!Array.isArray(value)) return [];
  return value
    .map(Number)
    .filter((timestamp) =>
      Number.isFinite(timestamp) &&
      timestamp > 0 &&
      timestamp <= now &&
      now - timestamp < EMAIL_LINK_WINDOW_MS
    )
    .sort((a, b) => a - b)
    .slice(-EMAIL_LINK_MAX_ATTEMPTS);
}

export function getEmailLinkLimitState(value, now = Date.now()) {
  const attempts = cleanEmailLinkAttempts(value, now);
  const remaining = Math.max(0, EMAIL_LINK_MAX_ATTEMPTS - attempts.length);
  if (remaining === 0) {
    return {
      canSend: false,
      reason: "hourly_limit",
      attempts,
      remaining: 0,
      retryAt: attempts[0] + EMAIL_LINK_WINDOW_MS,
    };
  }

  const last = attempts.at(-1);
  const retryAt = last ? last + EMAIL_LINK_COOLDOWN_MS : 0;
  if (last && now < retryAt) {
    return {
      canSend: false,
      reason: "cooldown",
      attempts,
      remaining,
      retryAt,
    };
  }

  return { canSend: true, reason: "", attempts, remaining, retryAt: 0 };
}

export function recordEmailLinkAttempt(value, now = Date.now()) {
  return [...cleanEmailLinkAttempts(value, now), now].slice(-EMAIL_LINK_MAX_ATTEMPTS);
}

export function formatEmailLinkWait(milliseconds) {
  const minutes = Math.max(1, Math.ceil(Math.max(0, milliseconds) / 60000));
  return minutes < 2 ? "کمتر از یک دقیقه" : String(minutes) + " دقیقه";
}

export const EMAIL_LINK_WINDOW_MS = 60 * 60 * 1000;
export const EMAIL_LINK_COOLDOWN_MS = 60 * 1000;

export function cleanEmailLinkAttempts(value, now = Date.now()) {
  if (!Array.isArray(value)) return [];
  return value.map(Number)
    .filter(timestamp => Number.isFinite(timestamp) && timestamp > 0 &&
      timestamp <= now && now - timestamp < EMAIL_LINK_WINDOW_MS)
    .sort((a, b) => a - b)
    .slice(-60);
}

export function getEmailLinkLimitState(value, now = Date.now()) {
  const attempts = cleanEmailLinkAttempts(value, now);
  const last = attempts.at(-1);
  const retryAt = last ? last + EMAIL_LINK_COOLDOWN_MS : 0;
  if (last && now < retryAt) {
    return { canSend: false, reason: 'cooldown', attempts, retryAt };
  }
  return { canSend: true, reason: '', attempts, retryAt: 0 };
}

export function recordEmailLinkAttempt(value, now = Date.now()) {
  return [...cleanEmailLinkAttempts(value, now), now].slice(-60);
}

export function formatEmailLinkWait(milliseconds) {
  const seconds = Math.max(1, Math.ceil(Math.max(0, milliseconds) / 1000));
  if (seconds < 60) return String(seconds) + ' ثانیه';
  return 'حدود یک دقیقه';
}

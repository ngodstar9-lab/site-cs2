(() => {
  const existing = window.MAZESTA_CONFIG && typeof window.MAZESTA_CONFIG === 'object'
    ? window.MAZESTA_CONFIG
    : {};
  window.MAZESTA_CONFIG = Object.freeze({
    ...existing,
    // Set this public value after creating the MAZESTA widget in Cloudflare.
    // Keep the matching Secret Key only in Supabase Auth settings.
    turnstileSiteKey: String(existing.turnstileSiteKey || '').trim()
  });
})();

const SITE_KEY = String(window.MAZESTA_CONFIG?.turnstileSiteKey || '').trim();
let scriptPromise;

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => window.turnstile
      ? resolve(window.turnstile)
      : reject(new Error('Cloudflare Turnstile loaded without its API.'));
    script.onerror = () => reject(new Error('Cloudflare Turnstile script could not be loaded.'));
    document.head.append(script);
  });

  return scriptPromise;
}

export class TurnstileGate {
  constructor({ container, status }) {
    this.container = container;
    this.status = status;
    this.widgetId = null;
    this.token = null;
    this.mounting = null;
  }

  get enabled() {
    return Boolean(SITE_KEY);
  }

  getToken() {
    if (!this.enabled) return undefined;
    if (!this.token) {
      throw new Error('ابتدا آزمون امنیتی Cloudflare را کامل کن.');
    }
    return this.token;
  }

  async mount() {
    if (!this.container) return;
    if (!this.enabled) {
      this.container.hidden = true;
      if (this.status) this.status.textContent = '';
      return;
    }

    this.container.hidden = false;
    if (this.widgetId !== null && window.turnstile) {
      this.reset();
      return;
    }
    if (this.mounting) return this.mounting;

    this.mounting = (async () => {
      const turnstile = await loadTurnstileScript();
      if (this.widgetId !== null) return;
      this.widgetId = turnstile.render(this.container, {
        sitekey: SITE_KEY,
        theme: 'dark',
        size: 'normal',
        action: 'account',
        callback: (token) => {
          this.token = token;
          if (this.status) this.status.textContent = 'بررسی امنیتی تأیید شد.';
        },
        'expired-callback': () => {
          this.token = null;
          if (this.status) this.status.textContent = 'زمان آزمون تمام شد؛ دوباره آن را انجام بده.';
        },
        'error-callback': () => {
          this.token = null;
          if (this.status) this.status.textContent = 'بررسی امنیتی بارگذاری نشد؛ اتصال را بررسی و دوباره تلاش کن.';
        }
      });
    })();

    try {
      await this.mounting;
    } catch (error) {
      this.mounting = null;
      if (this.status) this.status.textContent = 'آزمون Cloudflare در دسترس نیست.';
      throw error;
    } finally {
      this.mounting = null;
    }
  }

  reset() {
    this.token = null;
    if (this.widgetId !== null && window.turnstile) {
      window.turnstile.reset(this.widgetId);
    }
    if (this.status) this.status.textContent = '';
  }
}

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

const SUPABASE_URL = 'https://hikjvtvtexzdpkrstugx.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_kqMNndRFoqWrzRAdcBmk0A_gkqBrgej';
const MAZESTA_AUTH_STORAGE_KEY = 'sb-hikjvtvtexzdpkrstugx-auth-token';

// Keep this exact key shared by the storefront, account page, admin panel and
// email-verification page. Supabase persists the session in localStorage and
// refreshes it between visits; signing out is the only normal way to clear it.
export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
    storage: window.localStorage,
    storageKey: MAZESTA_AUTH_STORAGE_KEY
  }
});

export const MAZESTA_VERIFY_URL = 'https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html';
export const MAZESTA_HOME_URL = 'https://ngodstar9-lab.github.io/site-cs2/mazesta/';

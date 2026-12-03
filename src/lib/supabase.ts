import { createClient } from '@supabase/supabase-js';
import { parsePasswordRecoveryLink } from './passwordRecovery';
import { takeTechsafeCallback } from './techsafe/authorizationCallback.mjs';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

const startupUrl = new URL(window.location.href);
let techsafeCallback = takeTechsafeCallback(startupUrl);
const isTechsafeCallback = techsafeCallback !== null;
if (isTechsafeCallback) window.history.replaceState(window.history.state, '', startupUrl);

export function consumeTechsafeCallback() {
  const callback = techsafeCallback;
  techsafeCallback = null;
  return callback;
}

let recoveryVerifier = '';
try {
  recoveryVerifier = window.localStorage.getItem(`sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token-code-verifier`) || '';
} catch { /* The login screen reports unavailable browser storage. */ }
// Capture before the SDK can remove callback parameters. Recovery is verified
// explicitly on submit; other OAuth and session-transfer callbacks stay intact.
export const passwordRecoveryLink = parsePasswordRecoveryLink(startupUrl, recoveryVerifier);

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: !passwordRecoveryLink.active && !isTechsafeCallback,
    flowType: 'pkce',
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
  },
});

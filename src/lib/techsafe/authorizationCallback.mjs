// Capture this callback before the Supabase SDK handles its own PKCE and
// recovery parameters. Only the registered integration page owns these fields.
export function takeTechsafeCallback(url) {
  const params = url.searchParams;
  if (url.pathname !== '/settings/integrations' || params.get('integration') !== 'techsafe' ||
      !params.has('state') || (!params.has('code') && !params.has('error'))) return null;
  const callback = { action: 'callback', state: params.get('state'), code: params.get('code'), error: params.get('error') };
  for (const key of ['state', 'code', 'error', 'error_description', 'error_uri']) params.delete(key);
  return callback;
}

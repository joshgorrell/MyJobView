export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
export const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
export const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const challenge = async verifier => base64url(await digest(verifier));
export const fingerprint = async value => Array.from(await digest(value), byte => byte.toString(16).padStart(2, '0')).join('');

export function tenantRedirect(origin, subdomain, registered) {
  if (typeof subdomain !== 'string' || !/^[a-z0-9-]+$/.test(subdomain) || origin !== `https://${subdomain}.myjobview.com`) return null;
  const uri = `${origin}/settings/integrations?integration=techsafe`;
  return registered.includes(uri) ? uri : null;
}

export function verifiedConnection(remote, local) {
  if (remote.status === 'disconnected' && !local) return { status: 'disconnected' };
  if (remote.status === 'revoked' || (remote.status === 'disconnected' && local)) return { status: 'disconnected' };
  if (remote.status === 'active' && local && !local.disconnected_at &&
      remote.connectionId === local.connection_id && remote.generation === local.generation) {
    return { status: 'connected', dealer: remote.dealer };
  }
  return { status: remote.status === 'paused' ? 'paused' : 'incomplete', dealer: remote.dealer };
}

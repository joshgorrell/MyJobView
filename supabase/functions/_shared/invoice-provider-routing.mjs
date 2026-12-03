// Server-side routing only. Never authorizes a charge; invoice origin is irrelevant.
export function resolveInvoiceProvider({organizationId, environment, method, routes, connections}) {
 if (!organizationId || !['sandbox','production'].includes(environment) || !['card','ach','recurring'].includes(method)) throw new Error('Invalid payment scope');
 const matches=routes.filter(r=>r.organization_id===organizationId && r.environment===environment && r.method===method);
 if (!matches.length) return {kind:'legacy',chargeAuthorized:false};
 if (matches.length!==1) throw new Error('Ambiguous payment route');
 const provider=matches[0].provider;
 if (!['quickbooks','stripe'].includes(provider)) throw new Error('Unsupported payment provider');
 const candidates=connections.filter(c=>c.organization_id===organizationId && c.environment===environment && c.provider===provider);
 if (candidates.length!==1) throw new Error('Merchant connection unavailable');
 const c=candidates[0];
 if (!c.enabled || !c.verified_at || !c.merchant_account_id || (provider==='stripe'&&!c.vault_secret_id)) throw new Error('Merchant connection unavailable');
 return {kind:'configured',provider,merchantAccountId:c.merchant_account_id,chargeAuthorized:false};
}

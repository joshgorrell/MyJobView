export interface ProviderLink {
  id: string;
  account_number: string;
  provider: { id: string; name: string };
  contract: { id: string; status: string; contact: { full_name: string | null } | null };
}

export interface ProviderException {
  accountNumber: string;
  issue: 'provider_only' | 'mjv_only' | 'inactive_agreement' | 'duplicate_mjv' | 'duplicate_roster';
  links: ProviderLink[];
}

// Provider IDs are opaque: preserve leading zeros, punctuation and case.
// Require a deliberately minimal export so no PINs or emergency contacts enter this tool.
export function parseActiveRoster(text: string): string[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter(line => line.trim());
  const parseCell = (line: string) => {
    const value = line.trim();
    if (/^"([^"]|"")*"$/.test(value)) return value.slice(1, -1).replace(/""/g, '"').trim();
    if (/[,;\t|"]/.test(value)) throw new Error('Use a CSV containing only the Account Number column.');
    return value;
  };
  if (!lines.length || !/^account[ _]number$/i.test(parseCell(lines[0]))) throw new Error('The first row must be Account Number.');
  const accounts = lines.slice(1).map(parseCell);
  if (!accounts.length) throw new Error('The roster is empty. No comparison was made.');
  if (accounts.some(value => !value || value.length > 100 || /[\x00-\x1f]/.test(value))) throw new Error('The roster contains an invalid account number.');
  return accounts;
}

export function reconcileActiveRoster(providerId: string, roster: string[], links: ProviderLink[]) {
  const counts = new Map<string, number>();
  for (const account of roster) counts.set(account, (counts.get(account) ?? 0) + 1);
  const byNumber = new Map<string, ProviderLink[]>();
  for (const link of links.filter(link => link.provider.id === providerId)) {
    const key = link.account_number.trim();
    byNumber.set(key, [...(byNumber.get(key) ?? []), link]);
  }
  const exceptions: ProviderException[] = [];
  let matched = 0;
  for (const [accountNumber, count] of counts) {
    const records = byNumber.get(accountNumber) ?? [];
    const active = records.filter(record => record.contract.status === 'active');
    if (count > 1) exceptions.push({ accountNumber, issue: 'duplicate_roster', links: records });
    if (records.length > 1) exceptions.push({ accountNumber, issue: 'duplicate_mjv', links: records });
    if (!records.length) exceptions.push({ accountNumber, issue: 'provider_only', links: [] });
    else if (!active.length) exceptions.push({ accountNumber, issue: 'inactive_agreement', links: records });
    else if (count === 1 && records.length === 1) matched++;
  }
  for (const [accountNumber, records] of byNumber) {
    if (counts.has(accountNumber)) continue;
    if (records.length > 1) exceptions.push({ accountNumber, issue: 'duplicate_mjv', links: records });
    if (records.some(record => record.contract.status === 'active')) exceptions.push({ accountNumber, issue: 'mjv_only', links: records });
  }
  return { matched, rosterCount: counts.size, exceptions };
}

export function findUnlinkedActiveAgreements<T extends {id: string; status: string}>(contracts: T[], links: ProviderLink[]): T[] {
  const linked = new Set(links.map(link => link.contract.id));
  return contracts.filter(contract => contract.status === 'active' && !linked.has(contract.id));
}

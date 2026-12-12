import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp } from 'lucide-react';
import { findUnlinkedActiveAgreements, parseActiveRoster, reconcileActiveRoster, type ProviderLink, type ProviderException } from '../../lib/monitoringReconciliation';

type Agreement = { id: string; status: string; contract_number: string | null; contact: { full_name: string | null } | null };
const LABELS: Record<ProviderException['issue'], string> = {
  provider_only: 'Provider account not linked in MJV',
  mjv_only: 'Active MJV agreement missing from roster',
  inactive_agreement: 'Provider account linked only to inactive agreements',
  duplicate_mjv: 'Multiple MJV account links',
  duplicate_roster: 'Repeated account number in roster',
};

export default function MonitoringProviderReconciliation({ providers, links, contracts }: {
  providers: { id: string; name: string }[];
  links: ProviderLink[];
  contracts: Agreement[];
}) {
  const [providerId, setProviderId] = useState('');
  const [roster, setRoster] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const readSequence = useRef(0);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const unlinked = findUnlinkedActiveAgreements(contracts, links);
  const report = providerId && roster ? reconcileActiveRoster(providerId, roster, links) : null;

  return <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-4">
    <div>
      <h3 className="text-base font-semibold text-gray-900">Provider reconciliation</h3>
      <p className="text-sm text-gray-600">Compare a complete active-account roster from one provider with MJV. Review differences before changing billing or monitoring.</p>
    </div>
    <button type="button" onClick={() => setShowUnlinked(!showUnlinked)} aria-expanded={showUnlinked}
      className="flex w-full items-center gap-2 rounded-lg border border-gray-200 p-3 text-left text-sm">
      <AlertTriangle className="w-4 h-4 text-amber-600" />
      <span className="flex-1">{unlinked.length} active agreements without a provider account link</span>
      <span className="text-blue-700">{showUnlinked ? 'Hide' : 'Review'}</span>
    </button>
    {showUnlinked && <div className="max-h-64 overflow-auto rounded-lg border border-gray-200">
      {unlinked.length ? unlinked.map(agreement => <div key={agreement.id} className="flex justify-between gap-2 p-2 border-b text-sm">
        <span>{agreement.contact?.full_name || 'Monitoring agreement'}</span><span>{agreement.contract_number || agreement.id}</span>
      </div>) : <p className="p-3 text-sm text-gray-600">All active agreements have a provider link.</p>}
    </div>}
    <div className="grid sm:grid-cols-2 gap-3">
      <label className="text-sm text-gray-700">Monitoring provider
        <select value={providerId} onChange={e => { readSequence.current++; setProviderId(e.target.value); setRoster(null); setError(''); }} className="mt-1 w-full rounded-lg border border-gray-300 p-2">
          <option value="">Select provider</option>
          {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select>
      </label>
      <label className="text-sm text-gray-700">Active accounts CSV
        <input key={providerId} type="file" accept=".csv,text/csv" disabled={!providerId}
          className="mt-1 block w-full text-sm border border-gray-300 rounded-lg p-2"
          onChange={async e => {
            const sequence = ++readSequence.current;
            const file = e.target.files?.[0];
            setRoster(null); setError('');
            if (!file) return;
            if (file.size > 2_000_000) { setError('Use a CSV smaller than 2 MB.'); return; }
            try { const rows = parseActiveRoster(await file.text()); if (sequence === readSequence.current) setRoster(rows); }
            catch (err) { if (sequence === readSequence.current) setError(err instanceof Error ? err.message : 'Could not read roster.'); }
          }} />
      </label>
    </div>
    <p className="text-xs text-gray-500 flex gap-2"><FileUp className="w-4 h-4 shrink-0" /> Use a complete, current export of active accounts with one column headed Account Number. Preserve leading zeros. File stays in this browser; no information is uploaded or changed.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {report && <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
        <div className="border rounded-lg p-3"><p className="text-gray-500">Unique roster IDs</p><strong>{report.rosterCount}</strong></div>
        <div className="border rounded-lg p-3"><p className="text-gray-500">Clean matches</p><strong className="text-emerald-700">{report.matched}</strong></div>
        <div className="border rounded-lg p-3"><p className="text-gray-500">Exceptions</p><strong className="text-amber-700">{report.exceptions.length}</strong></div>
      </div>
      {report.exceptions.length ? <div className="overflow-x-auto max-h-96">
        <table className="w-full text-sm text-left"><thead><tr className="bg-gray-50"><th className="p-2">Account</th><th className="p-2">Review reason</th><th className="p-2">Linked customers</th></tr></thead>
          <tbody>{report.exceptions.map(item => <tr key={item.accountNumber + ':' + item.issue} className="border-t">
            <td className="p-2 font-mono">{item.accountNumber}</td><td className="p-2">{LABELS[item.issue]}</td>
            <td className="p-2">{item.links.map(link => link.contract.contact?.full_name || 'Customer').join(', ') || '—'}</td>
          </tr>)}</tbody></table>
      </div> : <p className="text-sm text-emerald-700 flex items-center gap-2"><CheckCircle2 className="w-4 h-4"/> No differences detected against this roster.</p>}
      <p className="text-xs text-gray-500">Agreement status is not payment status. Exceptions are indicators for staff review, not proof of billing leakage or authorization to disconnect service.</p>
    </div>}
  </section>;
}

import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { nextRecurringInvoiceDate } from '../../lib/recurringInvoiceSchedule';
import { serviceKinds, serviceLabels } from './SecurityContractReviewFields';

export type MonitoringAccount = { provider_id: string; account_number: string; services: string[] };
type Provider = { id: string; name: string };
type MonitoringSetup = { contractId: string; organizationId: string; canManageProviders: boolean; legacyNumber: string; defaultServices: string[] };

function emptyAccount(services: string[], number = ''): MonitoringAccount {
  return { provider_id: '', account_number: number, services };
}

export function SecurityActivationDates({
  startDate, firstPaymentDate, calendarFirst = false, saving = false, monitoringSetup, onChange, onEditing,
}: {
  startDate: string;
  firstPaymentDate: string;
  calendarFirst?: boolean;
  saving?: boolean;
  monitoringSetup?: MonitoringSetup;
  onChange: (start: string, first: string, accounts?: MonitoringAccount[]) => Promise<boolean>;
  onEditing: (editing: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftStart, setDraftStart] = useState(startDate);
  const [draftFirst, setDraftFirst] = useState(firstPaymentDate);
  const [accounts, setAccounts] = useState<MonitoringAccount[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providerId, setProviderId] = useState('');
  const [providerName, setProviderName] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);
  const calendarDate = calendarFirst ? nextRecurringInvoiceDate(editing ? draftStart : startDate, 'monthly', 1) : null;

  async function edit() {
    setDraftStart(startDate);
    setDraftFirst(firstPaymentDate);
    setError('');
    setEditing(true);
    onEditing(true);
    if (!monitoringSetup) return;
    setLoading(true);
    setAccounts([]);
    try {
      const [options, saved] = await Promise.all([
        supabase.rpc('security_monitoring_provider_options', { p_organization_id: monitoringSetup.organizationId }),
        supabase.from('security_monitoring_accounts').select('provider_id,account_number,services')
          .eq('contract_id', monitoringSetup.contractId).order('position'),
      ]);
      if (options.error || saved.error) throw new Error(options.error?.message ?? saved.error?.message);
      setProviders(options.data ?? []);
      setAccounts(saved.data?.length ? saved.data : [emptyAccount(monitoringSetup.defaultServices, monitoringSetup.legacyNumber)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load monitoring accounts.');
    } finally {
      setLoading(false);
    }
  }

  async function saveProvider() {
    if (!monitoringSetup || !providerName.trim()) return;
    setSavingProvider(true);
    setError('');
    try {
      const { data, error } = await supabase.rpc('security_monitoring_provider_options', {
        p_organization_id: monitoringSetup.organizationId, p_provider_id: providerId || null, p_name: providerName.trim(),
      });
      if (error) throw new Error(error.message);
      setProviders(data ?? []);
      setProviderId('');
      setProviderName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the provider.');
    } finally {
      setSavingProvider(false);
    }
  }

  function close() {
    setEditing(false);
    onEditing(false);
  }

  function updateAccount(index: number, update: Partial<MonitoringAccount>) {
    setAccounts(current => current.map((account, position) => position === index ? { ...account, ...update } : account));
  }

  const incompleteAccounts = monitoringSetup && (!accounts.length || accounts.some(account => !account.provider_id || !account.account_number.trim()));
  const inputClass = 'mt-1 block w-full rounded border bg-white p-2 text-black';
  return (
    <section className="mb-4 space-y-3 text-gray-900">
      <p>{calendarFirst ? 'Record the date monitoring went live at the monitoring station.' : 'Set the service and payment dates after installation and setup.'}</p>
      <button type="button" disabled={saving || editing} onClick={() => void edit()} className="text-blue-700 disabled:opacity-60">
        <Pencil className="mr-1 inline h-4 w-4" />
        {calendarFirst ? (startDate ? 'Edit activation and accounts' : 'Record system activation') : 'Edit activation dates'}
      </button>
      <label className="block">Monitoring starts
        <input type="date" disabled={!editing} value={editing ? draftStart : startDate}
          onChange={event => setDraftStart(event.target.value)} className={inputClass} />
      </label>
      <label className="block">{calendarFirst ? 'Recurring billing starts' : 'First payment scheduled'}
        <input type="date" disabled={!editing || calendarFirst} value={calendarFirst ? calendarDate ?? '' : editing ? draftFirst : firstPaymentDate}
          onChange={event => setDraftFirst(event.target.value)} className={inputClass} />
      </label>
      <p className="text-sm">Allow at least 10 days for the payment notice. A delayed notice delays the debit.</p>
      {editing && monitoringSetup && (
        <>
          {loading && <p role="status">Loading monitoring accounts…</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {accounts.map((account, index) => (
            <fieldset key={index} className="space-y-2 rounded border p-3">
              <legend className="px-1 text-sm font-semibold">Monitoring Account {accounts.length > 1 ? index + 1 : ''}</legend>
              <label className="block text-sm">Provider
                <select value={account.provider_id} onChange={event => updateAccount(index, { provider_id: event.target.value })} className={inputClass}>
                  <option value="">Select provider</option>
                  {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                </select>
              </label>
              <label className="block text-sm">Account Number
                <input type="text" maxLength={100} value={account.account_number}
                  onChange={event => updateAccount(index, { account_number: event.target.value })} className={inputClass} />
              </label>
              <details open={account.services.length > 0 || undefined}>
                <summary className="cursor-pointer text-sm font-medium">Services on This Account</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {serviceKinds.map(service => (
                    <label key={service} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={account.services.includes(service)} onChange={event => updateAccount(index, {
                        services: event.target.checked ? [...account.services, service] : account.services.filter(value => value !== service),
                      })} />
                      {serviceLabels[service]}
                    </label>
                  ))}
                </div>
              </details>
              {accounts.length > 1 && (
                <button type="button" onClick={() => setAccounts(current => current.filter((_, position) => position !== index))}
                  className="text-sm text-red-700">Remove Account</button>
              )}
            </fieldset>
          ))}
          {!loading && accounts.length > 0 && (
            <button type="button" className="flex items-center gap-1 text-sm font-medium text-blue-700"
              onClick={() => setAccounts(current => [...current, emptyAccount([])])}>
              <Plus className="h-4 w-4" /> Add Account
            </button>
          )}
          {monitoringSetup.canManageProviders && !loading && (
            <details className="rounded border p-3">
              <summary className="cursor-pointer text-sm font-medium">Manage Monitoring Providers</summary>
              <label className="mt-2 block text-sm">Provider to Edit
                <select value={providerId} onChange={event => {
                  setProviderId(event.target.value);
                  setProviderName(providers.find(provider => provider.id === event.target.value)?.name ?? '');
                }} className={inputClass}>
                  <option value="">Add new provider</option>
                  {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                </select>
              </label>
              <label className="mt-2 block text-sm">Provider Name
                <input value={providerName} maxLength={100} onChange={event => setProviderName(event.target.value)} className={inputClass} />
              </label>
              <button type="button" disabled={savingProvider || !providerName.trim()} onClick={() => void saveProvider()}
                className="mt-2 rounded border px-3 py-2 text-sm disabled:opacity-50">Save Provider</button>
            </details>
          )}
        </>
      )}
      {editing && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={saving || loading || !draftStart || (!calendarFirst && !draftFirst) || Boolean(incompleteAccounts)}
            onClick={async () => { if (await onChange(draftStart, draftFirst, monitoringSetup ? accounts : undefined)) close(); }}
            className="rounded bg-blue-700 p-2 text-white disabled:opacity-50">
            {calendarFirst ? 'Mark Activated and Draft Invoice' : 'Save activation dates'}
          </button>
          <button type="button" disabled={saving} onClick={close} className="rounded border p-2">Cancel</button>
        </div>
      )}
    </section>
  );
}

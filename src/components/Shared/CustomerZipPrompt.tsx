import { useState, useSyncExternalStore } from 'react';
import { finishZipRequest, getZipRequest, missingCustomerAddress, subscribeZipRequest } from '../../lib/customerZip';
import { supabase } from '../../lib/supabase';
import { AddressAutocomplete } from './AddressAutocomplete';

export function CustomerZipPrompt() {
  const request = useSyncExternalStore(subscribeZipRequest, getZipRequest);
  return request ? <CustomerInformationForm key={request.contactId} request={request} /> : null;
}

function CustomerInformationForm({ request }: { request: NonNullable<ReturnType<typeof getZipRequest>> }) {
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState(request.address);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputClass = 'mt-1 w-full rounded border border-gray-600 bg-gray-800 p-2';
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const missing = missingCustomerAddress(address);
    if (missing.length) {
      setError(`Enter ${missing.join(', ')}.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const updated = {
        street_address: address.street_address?.trim(),
        city: address.city?.trim(),
        state: address.state?.trim().toUpperCase(),
        zip_code: address.zip_code?.trim(),
      };
      const { error: saveError } = request.locationId
        ? await supabase.from('customer_locations').update(updated)
          .eq('id', request.locationId).eq('customer_contact_id', request.contactId).select('id').single()
        : await supabase.from('contacts').update(updated).eq('id', request.contactId).select('id').single();
      if (saveError) throw new Error(saveError.message);
      request.onAddressSaved?.(updated);
      finishZipRequest(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the customer address.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="customer-information-title">
    <form onSubmit={save} className="max-h-[90dvh] w-full max-w-sm overflow-auto rounded-xl border border-gray-600 bg-gray-900 p-5 text-white shadow-xl">
      <h2 id="customer-information-title" className="text-lg font-semibold">{editing ? 'Update Customer' : 'Incomplete Customer Information'}</h2>
      {!editing && <>
        <p className="mt-2 text-sm text-gray-300">{request.missing.length
          ? `${request.name} is missing ${request.missing.join(', ')}.`
          : 'A tax rate could not be established for this customer location.'}</p>
        <p className="mt-2 text-sm text-gray-300">{request.rate == null
          ? 'The dealer’s default sales tax rate may be used.'
          : `${request.fallback ? 'Primary dealer location tax rate' : 'Applicable tax rate'}: ${(request.rate * 100).toFixed(3)}%`}</p>
      </>}
      {editing && <fieldset disabled={busy} className="mt-4 space-y-2">
        <div className="block text-sm"><label htmlFor="customer-zip-street">Street address</label>
          <AddressAutocomplete id="customer-zip-street" value={address.street_address ?? ''} mapAddress={{ city: address.city, state: address.state, zip: address.zip_code }} className={inputClass}
            onChange={(street, parts) => setAddress(previous => ({ ...previous, street_address: street,
              city: parts ? parts.city || '' : previous.city, state: parts ? parts.state || '' : previous.state, zip_code: parts ? parts.zip || '' : previous.zip_code }))} />
        </div>
        {([['city', 'City'], ['state', 'State'], ['zip_code', 'ZIP code']] as const).map(([field, label]) =>
          <label key={field} className="block text-sm">{label}<input className={inputClass} value={address[field] ?? ''}
            onChange={event => setAddress(previous => ({ ...previous, [field]: event.target.value }))} /></label>)}
      </fieldset>}
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-3">
        <button type="button" disabled={busy} onClick={() => editing ? setEditing(false) : setEditing(true)} className="px-3 py-2">{editing ? 'Back' : 'Update Customer'}</button>
        {editing
          ? <button key="save" type="submit" disabled={busy} className="rounded bg-blue-600 px-4 py-2">{busy ? 'Saving…' : 'Save and return'}</button>
          : <button key="continue" type="button" onClick={() => finishZipRequest(true)} className="rounded bg-blue-600 px-4 py-2">Continue</button>}
      </div>
    </form>
  </div>;
}

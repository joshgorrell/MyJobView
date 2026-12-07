import { supabase } from './supabase';

export function validCustomerZip(value: unknown): value is string {
  return typeof value === 'string' && /^\d{5}(-\d{4})?$/.test(value.trim());
}

export type CustomerTaxAddress = {
  street_address?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
};

export function missingCustomerAddress(address: CustomerTaxAddress) {
  return [
    !address.street_address?.trim() && 'street address',
    !address.city?.trim() && 'city',
    !/^[A-Za-z]{2}$/.test(address.state?.trim() ?? '') && 'state',
    !validCustomerZip(address.zip_code) && 'ZIP code',
  ].filter(Boolean);
}

type CustomerRequest = {
  contactId: string;
  name: string;
  address: CustomerTaxAddress;
  missing: ReturnType<typeof missingCustomerAddress>;
  rate?: number | null;
  fallback: boolean;
  locationId?: string;
  onAddressSaved?: (address: CustomerTaxAddress) => void;
  resolve: (proceed: boolean) => void;
};

let request: CustomerRequest | null = null;
const listeners = new Set<() => void>();
export const subscribeZipRequest = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getZipRequest = () => request;
export function finishZipRequest(proceed: boolean) {
  const pending = request;
  request = null;
  listeners.forEach(listener => listener());
  pending?.resolve(proceed);
}

export async function confirmCustomerInformation(
  contactId: string,
  options: { location?: (CustomerTaxAddress & { id?: string }) | null; rate?: number | null; fallback?: boolean; onAddressSaved?: (address: CustomerTaxAddress) => void } = {},
): Promise<boolean> {
  const { data: contact, error } = await supabase.from('contacts')
    .select('contact_name, street_address, city, state, zip_code')
    .eq('id', contactId)
    .single();
  if (error) throw error;
  const missing = missingCustomerAddress(options.location ?? contact);
  if (!missing.length && !options.fallback) return true;
  if (request) throw new Error('Finish the open customer information prompt first.');
  return new Promise(resolve => {
    request = { contactId, name: contact.contact_name, address: options.location ?? contact, missing, locationId: options.location?.id,
      onAddressSaved: options.onAddressSaved,
      rate: options.rate, fallback: options.fallback ?? false, resolve };
    listeners.forEach(listener => listener());
  });
}

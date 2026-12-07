import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { getDefaultTaxJurisdiction, lookupTaxRateByZip } from './taxCalculations';
import { validCustomerZip } from './customerZip';

export const missingDealerTaxRate = 'Sales tax rate unavailable. Verify the transaction address or configure the primary dealer location.';

export async function getDealerTaxFallback(organizationId: string) {
  const { data: office, error } = await supabase.from('company_offices')
    .select('address_line1, address_line2, city, state, zip')
    .eq('organization_id', organizationId)
    .eq('is_active', true)
    .order('is_headquarters', { ascending: false, nullsFirst: false })
    .order('display_order')
    .order('id')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!office?.address_line1?.trim() || !office.city?.trim() || !office.state || !validCustomerZip(office.zip)) return null;

  const address = {
    street: [office.address_line1, office.address_line2].filter(Boolean).join(' '),
    city: office.city.trim(),
    state: office.state.trim().toUpperCase(),
    zip: office.zip.trim(),
  };
  const configured = await getDefaultTaxJurisdiction(organizationId);
  const jurisdiction = await lookupTaxRateByZip(address.zip, address).catch(() => null);
  const matchingDefault = configured?.zip_code === address.zip
    && configured.state?.toUpperCase() === address.state.toUpperCase()
    && configured.city?.toLowerCase() === address.city.toLowerCase()
    ? configured : null;
  const rate = jurisdiction?.combined_rate ?? matchingDefault?.combined_rate;
  return rate == null ? null : { rate, address };
}

export function useDealerTaxFallback(organizationId?: string | null, enabled = true) {
  const [result, setResult] = useState<{ organizationId: string; fallback: Awaited<ReturnType<typeof getDealerTaxFallback>> }>();
  useEffect(() => {
    if (!organizationId || !enabled) return;
    let current = true;
    getDealerTaxFallback(organizationId).then(
      fallback => { if (current) setResult({ organizationId, fallback }); },
      () => { if (current) setResult({ organizationId, fallback: null }); },
    );
    return () => { current = false; };
  }, [organizationId, enabled]);
  return enabled && result?.organizationId === organizationId ? result?.fallback : undefined;
}

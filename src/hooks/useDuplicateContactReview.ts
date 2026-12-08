import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useDepartments } from '../contexts/DepartmentContext';
import { classifyDuplicate, duplicateFilters } from '../lib/contactDuplicates';
import type { ContactIdentity, DuplicateMatch, DuplicateRecord, DuplicateSource } from '../lib/contactDuplicates';
import { supabase } from '../lib/supabase';

const identityColumns = 'id, contact_name, company_name, email, phone, organization_id';
const columns = {
  contacts: identityColumns + ', first_name, last_name, contact_type, business_phone, mobile_phone',
  leads: identityColumns + ', contact_id, converted_from_contact_id',
};
const detailColumns = {
  contacts: columns.contacts + ', title, street_address, city, state, zip_code, notes, assigned_to',
  leads: columns.leads + ', opportunity_description',
};
const sources: DuplicateSource[] = ['contacts', 'leads'];

export function useDuplicateContactReview(input: ContactIdentity, enabled = true, excludedContactId = '', contactsOnly = false) {
  const { profile } = useAuth();
  const { hasModuleAccess, loading } = useDepartments();
  const organizationId = profile?.organization_id;
  const canReadContacts = !loading && hasModuleAccess('contacts');
  const canReadLeads = !loading && hasModuleAccess('leads');
  const canReadUnassigned = !loading && hasModuleAccess('fishbowl');
  const readKey = JSON.stringify([organizationId, canReadContacts, canReadLeads, canReadUnassigned]);
  const searchKey = JSON.stringify([readKey, enabled, input, excludedContactId, contactsOnly]);
  const [result, setResult] = useState<{ key: string; matches: DuplicateMatch[] }>({ key: '', matches: [] });
  const [dismissedKey, setDismissedKey] = useState('');
  const [selection, setSelection] = useState<{ key: string; match: DuplicateMatch } | null>(null);
  const [detail, setDetail] = useState<{ selection: typeof selection; record: DuplicateRecord | null } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const backButton = useRef<HTMLButtonElement | null>(null);
  const selected = selection?.key === readKey ? selection : null;

  useEffect(() => {
    if (!enabled || !organizationId || !navigator.onLine) return;
    const controller = new AbortController();
    const identity: ContactIdentity = JSON.parse(searchKey)[2];
    const timer = setTimeout(async () => {
      try {
        const matchesBySource = await Promise.all(sources.map(async source => {
          if (contactsOnly && source === 'leads') return [];
          if (source === 'contacts' ? !canReadContacts : (!canReadLeads && !canReadUnassigned)) return [];
          const filters = duplicateFilters(identity, source);
          if (!filters.length) return [];
          let query = supabase.from(source).select(columns[source]).eq('organization_id', organizationId);
          if (source === 'contacts' && excludedContactId) query = query.neq('id', excludedContactId);
          if (source === 'leads' && !canReadLeads) query = query.eq('status', 'unclaimed').eq('is_fishbowl', true);
          const { data } = await query.or(filters.join(',')).order('id').limit(100).abortSignal(controller.signal);
          return ((data ?? []) as unknown as DuplicateRecord[])
            .map(record => classifyDuplicate(identity, record, source))
            .filter((match): match is DuplicateMatch => match !== null);
        }));
        if (controller.signal.aborted) return;
        const contactIds = new Set(matchesBySource[0].map(match => match.record.id));
        const matches = matchesBySource.flat().filter(({ record, source }) =>
          source === 'contacts' || !contactIds.has(record.contact_id || record.converted_from_contact_id || ''));
        matches.sort((a, b) => Number(a.relatedBusiness) - Number(b.relatedBusiness) || b.reasons.length - a.reasons.length);
        setResult({ key: searchKey, matches });
      } catch {
        // Duplicate matching is advisory, including when connectivity changes.
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [searchKey, enabled, organizationId, canReadContacts, canReadLeads, canReadUnassigned, excludedContactId, contactsOnly]);

  useEffect(() => {
    if (!selected || !organizationId) return;
    const controller = new AbortController();
    const { source, record } = selected.match;
    const load = async () => {
      let query = supabase.from(source).select(detailColumns[source]).eq('id', record.id).eq('organization_id', organizationId);
      if (source === 'leads' && !canReadLeads) query = query.eq('status', 'unclaimed').eq('is_fishbowl', true);
      const { data } = await query.abortSignal(controller.signal).maybeSingle();
      if (!controller.signal.aborted) setDetail({ selection: selected, record: data as unknown as DuplicateRecord | null });
    };
    void load().catch(() => {
      if (!controller.signal.aborted) setDetail({ selection: selected, record: null });
    });
    backButton.current?.focus();
    return () => controller.abort();
  }, [selected, organizationId, canReadLeads]);

  function closeReview() {
    setSelection(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return {
    matches: result.key === searchKey && dismissedKey !== searchKey ? result.matches : [],
    dismiss: () => setDismissedKey(searchKey),
    selected: selected?.match ?? null,
    loading: Boolean(selected && detail?.selection !== selected),
    record: selected && detail?.selection === selected ? detail.record : null,
    open: (match: DuplicateMatch, button: HTMLButtonElement) => {
      trigger.current = button;
      setSelection({ key: readKey, match });
    },
    close: closeReview,
    backButton,
  };
}


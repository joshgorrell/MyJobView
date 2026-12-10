import { generateUniqueUsername } from '../../lib/username';
import { useDuplicateContactReview } from '../../hooks/useDuplicateContactReview';
import { DuplicateContactDetails, DuplicateContactWarning } from '../Contacts/DuplicateContactReview';
import { SalesTaxLabel } from '../Shared/SalesTaxLabel';
import { TaxExemptionCertificateRequest } from '../Shared/TaxExemptionCertificateRequest';
import { confirmCustomerInformation, validCustomerZip } from '../../lib/customerZip';
import { notify } from '../../lib/feedback';
import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { getDealerTaxFallback, missingDealerTaxRate } from '../../lib/dealerTax';
import { useAuth } from '../../contexts/AuthContext';
import { Contact, Lead } from '../../lib/types';
import { X, Search, AlertCircle, DollarSign, Sparkles, UserPlus, MapPin } from 'lucide-react';
import { getApplicableTaxRate, lookupTaxRateByZip, formatTaxRate } from '../../lib/taxCalculations';
import type { ProposalPrefill } from '../AIAssistant/AIAssistant';
import { CustomerLocationSelector, type CustomerLocation } from '../Contacts/CustomerLocationSelector';

interface CreateProposalModalProps {
  onClose: () => void;
  onCreated: (proposalId: string, prefillRooms?: ProposalPrefill['rooms']) => void;
  contactId?: string;
  leadId?: string;
  prefill?: ProposalPrefill;
}

type SearchResult = {
  id: string;
  contact_name: string;
  company_name?: string | null;
  email?: string | null;
  phone?: string | null;
  zip_code?: string | null;
  source: 'contact' | 'lead';
  raw: Contact | Lead;
};

type ProposalDraft = {
  searchQuery: string;
  title: string;
  taxEnvironment: 'residential' | 'commercial';
  taxProjectType: string;
  zipCode: string;
  manualTaxRate: string;
  selectedSalesRep: string;
  selectedDesigner?: string;
  selectedResult: SearchResult | null;
  selectedLocation: CustomerLocation | null;
};

const PROPOSAL_DRAFT_KEY = 'myjobview:create-proposal-draft';

function readProposalDraft(): ProposalDraft | null {
  const saved = sessionStorage.getItem(PROPOSAL_DRAFT_KEY);
  if (!saved) return null;

  try {
    return JSON.parse(saved) as ProposalDraft;
  } catch {
    sessionStorage.removeItem(PROPOSAL_DRAFT_KEY);
    return null;
  }
}

export default function CreateProposalModal({ onClose, onCreated, contactId, leadId: initialLeadId, prefill }: CreateProposalModalProps) {
  const { profile } = useAuth();
  const savedDraft = prefill || contactId || initialLeadId ? null : readProposalDraft();
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState('');
  const [selectedResult, setSelectedResult] = useState<SearchResult | null>(savedDraft?.selectedResult || null);
  const [chosenLeadContact, setChosenLeadContact] = useState<{ leadId: string; id: string; name: string } | null>(null);
  const leadIdentity = selectedResult?.source === 'lead' ? selectedResult.raw as Lead : null;
  const chosenContact = chosenLeadContact?.leadId === leadIdentity?.id ? chosenLeadContact : null;
  const review = useDuplicateContactReview({
    contact_name: leadIdentity?.contact_name,
    company_name: leadIdentity?.company_name,
    email: leadIdentity?.email,
    phone: leadIdentity?.phone,
  }, Boolean(leadIdentity && !leadIdentity.contact_id && !leadIdentity.converted_from_contact_id && !chosenContact), '', true);
  const [selectedLocation, setSelectedLocation] = useState<CustomerLocation | null>(savedDraft?.selectedLocation || null);
  const [searchQuery, setSearchQuery] = useState(prefill?.contactSearchName || savedDraft?.searchQuery || '');
  const [title, setTitle] = useState(prefill?.title || savedDraft?.title || '');
  const [taxEnvironment, setTaxEnvironment] = useState<'residential' | 'commercial'>(prefill?.taxEnvironment || savedDraft?.taxEnvironment || 'residential');
  const [taxProjectType, setTaxProjectType] = useState<string>(prefill?.taxProjectType || savedDraft?.taxProjectType || 'general_installation_repair');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const submitting = useRef(false);
  const searchRequestRef = useRef(0);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [updatingZip, setUpdatingZip] = useState(false);
  const [taxRate, setTaxRate] = useState<number | null>(null);
  const [taxLookupStatus, setTaxLookupStatus] = useState<'idle' | 'loading' | 'success' | 'failed'>('idle');
  const [taxLookupError, setTaxLookupError] = useState<string>('');
  const [manualTaxRate, setManualTaxRate] = useState(savedDraft?.manualTaxRate || '');
  const [salesReps, setSalesReps] = useState<any[]>([]);
  const [selectedSalesRep, setSelectedSalesRep] = useState<string>(savedDraft?.selectedSalesRep || (profile?.is_sales_rep ? profile.id : ''));
  const [selectedDesigner, setSelectedDesigner] = useState(savedDraft?.selectedDesigner || '');
  const [designers, setDesigners] = useState<{id:string;full_name:string}[]>([]);
  const [designerError, setDesignerError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setDesigners([]);
    setDesignerError('');
    if (!profile?.organization_id) return;
    supabase.from('profiles').select('id,full_name').eq('organization_id',profile.organization_id)
      .eq('is_active',true).is('contact_id',null).order('full_name').then(({data,error}) => {
        if (cancelled) return;
        if (error) setDesignerError('Unable to load designers. Reopen this form to retry.');
        else setDesigners(data || []);
      });
    return () => { cancelled = true; };
  }, [profile?.organization_id]);
  const [zipCode, setZipCode] = useState(savedDraft?.zipCode || '');

  useEffect(() => {
    const draft: ProposalDraft = {
      searchQuery,
      title,
      taxEnvironment,
      taxProjectType,
      zipCode,
      manualTaxRate,
      selectedSalesRep,
      selectedDesigner,
      selectedResult,
      selectedLocation,
    };
    sessionStorage.setItem(PROPOSAL_DRAFT_KEY, JSON.stringify(draft));
  }, [searchQuery, title, taxEnvironment, taxProjectType, zipCode, manualTaxRate, selectedSalesRep, selectedDesigner, selectedResult, selectedLocation]);

  const projectTypes = [
    { value: 'original_construction', label: 'Original Construction' },
    { value: 'remodel', label: 'Remodel' },
    { value: 'general_installation_repair', label: 'General Installation/Repair or Retail' },
    { value: 'exempt_project', label: 'Exempt Project' },
    { value: 'design_services', label: 'Design Services' },
    { value: 'maintenance_agreement', label: 'Maintenance Agreement' },
    { value: 'membership', label: 'Membership' },
    { value: 'security_monitoring', label: 'Security Monitoring' }
  ];

  const runSearch = useCallback(async (query: string) => {
    const request = ++searchRequestRef.current;
    const q = query.trim();
    setSearchResults([]);
    setSearchError('');
    if (!q) { setLoading(false); return; }
    setLoading(true);
    try {
      let contactQuery = supabase
        .from('contacts')
        .select('id, contact_name, company_name, email, phone, zip_code')
        .order('contact_name')
        .limit(25);

      let leadQuery = supabase
        .from('leads')
        .select('id, contact_name, company_name, email, phone, assigned_to, office_id, contact_id, converted_from_contact_id')
        .is('converted_at', null)
        .not('status', 'in', '("closed_won","closed_lost")')
        .order('contact_name')
        .limit(25);

      if (q) {
        contactQuery = contactQuery.or(
          `contact_name.ilike.%${q}%,company_name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`
        );
        leadQuery = leadQuery.or(
          `contact_name.ilike.%${q}%,company_name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%`
        );
      }

      const [{ data: contacts, error: contactsError }, { data: leads, error: leadsError }] = await Promise.all([
        contactQuery,
        leadQuery,
      ]);

      if (contactsError) throw contactsError;
      if (leadsError) throw leadsError;
      const results: SearchResult[] = [
        ...(contacts || []).map(c => ({
          id: c.id,
          contact_name: c.contact_name,
          company_name: c.company_name,
          email: c.email,
          phone: c.phone,
          zip_code: c.zip_code,
          source: 'contact' as const,
          raw: c as Contact,
        })),
        ...(leads || []).map(l => ({
          id: l.id,
          contact_name: l.contact_name,
          company_name: l.company_name,
          email: l.email,
          phone: l.phone,
          zip_code: null,
          source: 'lead' as const,
          raw: l as Lead,
        })),
      ];

      if (request === searchRequestRef.current) setSearchResults(results.sort((a, b) => {
        const rank = (result: SearchResult) => [result.contact_name, result.company_name, result.email, result.phone].reduce((best, value) => {
          const v = value?.toLowerCase() || '';
          const term = q.toLowerCase();
          return Math.min(best, v === term ? 0 : v.startsWith(term) ? 1 : v.includes(term) ? 2 : 3);
        }, 3);
        return rank(a) - rank(b) || a.contact_name.localeCompare(b.contact_name);
      }));
    } catch (err) {
      console.error('Search error:', err);
      if (request !== searchRequestRef.current) return;
      setSearchResults([]);
      setSearchError('Unable to search Contacts and Leads. Please try again.');
    } finally {
      if (request === searchRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (contactId) {
      loadContact(contactId);
    } else if (initialLeadId) {
      loadLeadById(initialLeadId);
    }
    if (profile?.role === 'admin' || (profile as any)?.can_edit_contact_assignments) {
      loadSalesReps();
    }
    if (profile?.id && profile.is_sales_rep && !selectedSalesRep) {
      setSelectedSalesRep(profile.id);
    }
  }, [contactId, initialLeadId, profile]);

  useEffect(() => {
    ++searchRequestRef.current;
    setSearchResults([]);
    setSearchError('');
    if (selectedResult || !searchQuery.trim()) { setLoading(false); return; }
    setLoading(true);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      runSearch(searchQuery);
    }, 200);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [searchQuery, selectedResult, runSearch]);

  useEffect(() => {
    const zip = selectedLocation?.zip_code || selectedResult?.zip_code || zipCode;
    if (zip) {
      lookupTaxRate(zip);
    }
  }, [selectedResult?.zip_code, selectedLocation?.zip_code]);

  async function loadSalesReps() {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role')
        .eq('is_sales_rep', true).eq('is_active', true)
        .order('full_name');
      if (error) throw error;
      setSalesReps(data || []);
    } catch (error) {
      console.error('Error loading sales reps:', error);
    }
  }

  async function loadContact(id: string) {
    try {
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      if (data) {
        setSelectedResult({ id: data.id, contact_name: data.contact_name, company_name: data.company_name, email: data.email, zip_code: data.zip_code, source: 'contact', raw: data });
        if (!title) setTitle(`Proposal for ${data.contact_name}`);
        setZipCode(data.zip_code || '');
      }
    } catch (error) {
      console.error('Error loading contact:', error);
    }
  }

  async function loadLeadById(id: string) {
    try {
      const { data, error } = await supabase
        .from('leads')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      if (data) {
        setSelectedResult({ id: data.id, contact_name: data.contact_name, company_name: data.company_name, email: data.email, zip_code: null, source: 'lead', raw: data });
        if (!title) setTitle(`Proposal for ${data.contact_name}`);
      }
    } catch (error) {
      console.error('Error loading lead:', error);
    }
  }

  async function lookupTaxRate(zip: string) {
    if (!zip || zip.trim().length < 5) return;

    try {
      setTaxLookupStatus('loading');
      setTaxLookupError('');

      const { data: jurisdiction } = await supabase
        .from('tax_jurisdictions')
        .select('combined_rate')
        .eq('organization_id', profile?.organization_id ?? '')
        .eq('zip_code', zip)
        .eq('is_active', true)
        .order('effective_date', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (jurisdiction) {
        setTaxRate(jurisdiction.combined_rate);
        setTaxLookupStatus('success');
        return;
      }

      try {
        const result = await lookupTaxRateByZip(zip);
        if (result) {
          setTaxRate(result.combined_rate);
          setTaxLookupStatus('success');
          return;
        }
      } catch (apiError: any) {
        setTaxLookupError(apiError.message || 'Failed to lookup tax rate');
      }

      setTaxRate(null);
      setTaxLookupStatus('failed');
      setTaxLookupError('Could not find tax rate. Please enter manually.');
    } catch (error) {
      console.error('Error looking up tax rate:', error);
      setTaxRate(null);
      setTaxLookupStatus('failed');
      setTaxLookupError('Tax lookup failed. Please enter rate manually.');
    }
  }

  async function updateContactZipCode() {
    if (!selectedResult || selectedResult.source !== 'contact' || !validCustomerZip(zipCode)) {
      notify('Please enter a ZIP code', { theme: 'violet', tone: 'warning' });
      return;
    }

    try {
      setUpdatingZip(true);
      const { error } = await supabase
        .from('contacts')
        .update({ zip_code: zipCode.trim() })
        .eq('id', selectedResult.id);
      if (error) throw error;
      setSelectedResult({ ...selectedResult, zip_code: zipCode.trim() });
      lookupTaxRate(zipCode.trim());
    } catch (error) {
      console.error('Error updating ZIP code:', error);
      notify('Failed to update ZIP code', { theme: 'violet', tone: 'error' });
    } finally {
      setUpdatingZip(false);
    }
  }

  async function handleCreate() {
    if (submitting.current || review.selected) return;
    if (!selectedResult) {
      notify('Please select a contact or lead', { theme: 'violet', tone: 'warning' });
      return;
    }
    if (!title) {
      notify('Please enter a title', { theme: 'violet', tone: 'warning' });
      return;
    }
    if (!taxProjectType) {
      notify('Please select a project type', { theme: 'violet', tone: 'warning' });
      return;
    }

    await doCreate();
  }

  async function doCreate() {
    if (!selectedResult) return;
    try {
      submitting.current = true;
      setCreating(true);

      const { data: companySettings, error: settingsError } = await supabase
        .from('company_settings')
        .select('id, job_module_settings')
        .maybeSingle();

      if (settingsError || !companySettings) {
        throw new Error('Could not load company settings');
      }

      const jobSettings = companySettings?.job_module_settings || {};
      const depositPercent = (jobSettings.deposit_default_percent || 0.5) * 100;

      const { data: userOffices } = await supabase
        .from('user_offices')
        .select('office_id')
        .eq('user_id', profile?.id)
        .limit(1)
        .maybeSingle();

      let resolvedContactId: string;
      let resolvedLeadId: string | null = null;

      if (selectedResult.source === 'contact') {
        resolvedContactId = selectedResult.id;
      } else {
        const lead = selectedResult.raw as Lead;
        resolvedLeadId = lead.id;

        // Leads created through MJV already have an explicit Contact relationship.
        // Never replace it with an email guess (shared addresses are common).
        const { data: linkedLead, error: linkedLeadError } = await supabase
          .from('leads')
          .select('contact_id, converted_from_contact_id')
          .eq('id', lead.id)
          .single();
        if (linkedLeadError) throw linkedLeadError;
        const linkedContactId = linkedLead?.contact_id || linkedLead?.converted_from_contact_id;
        if (linkedContactId) {
          const { data: linkedContact, error: linkedContactError } = await supabase
            .from('contacts')
            .select('id')
            .eq('id', linkedContactId)
            .maybeSingle();
          if (linkedContactError) throw linkedContactError;
          if (!linkedContact) throw new Error('The Contact linked to this Lead could not be found. Resolve the Lead Contact before creating a proposal.');
          resolvedContactId = linkedContact.id;
        } else {
          // Legacy leads have no canonical contact. Apply an existing contact only
          // after the user explicitly selected it in duplicate review.
          let existingContact: { id: string } | null = null;
          if (chosenContact) {
            const { data, error } = await supabase.from('contacts').select('id')
              .eq('organization_id', profile?.organization_id).eq('id', chosenContact.id).maybeSingle();
            if (error || !data) throw new Error('The selected contact is unavailable. Choose another contact and try again.');
            existingContact = data;
          }
          if (existingContact) {
            resolvedContactId = existingContact.id;
          } else {
            let officeId = lead.office_id || userOffices?.office_id;
            if (!officeId) {
              const { data: office } = await supabase.from('company_offices').select('id')
                .eq('organization_id', profile?.organization_id).order('display_order').limit(1).maybeSingle();
              officeId = office?.id;
            }
            if (!officeId) throw new Error('Set up a dealer office before creating the lead contact.');
            const username = await generateUniqueUsername(lead.contact_name, supabase);
            const { data: newContact, error: contactError } = await supabase
              .from('contacts')
              .insert({
                contact_name: lead.contact_name,
                username,
                company_name: lead.company_name || null,
                email: lead.email || null,
                phone: lead.phone || null,
                contact_type: 'lead',
                zip_code: zipCode.trim() || null,
                office_id: officeId,
                assigned_to: lead.assigned_to || profile?.id || null,
                created_by: profile?.id,
              })
              .select('id')
              .single();
            if (contactError) throw contactError;
            resolvedContactId = newContact.id;
          }
          const { error: linkError } = await supabase
            .from('leads')
            .update({ contact_id: resolvedContactId, converted_from_contact_id: resolvedContactId })
            .eq('id', lead.id);
          if (linkError) throw linkError;
        }
      }

      const { data: contact, error: contactError } = await supabase.from('contacts')
        .select('street_address, city, state, zip_code')
        .eq('id', resolvedContactId).single();
      if (contactError) throw contactError;
      const manualRate = manualTaxRate.trim() ? Number(manualTaxRate) / 100 : null;
      if (manualRate != null && (!Number.isFinite(manualRate) || manualRate < 0 || manualRate > 1)) {
        throw new Error('Enter a valid sales tax rate.');
      }
      const location = selectedLocation ?? contact;
      const zip = location.zip_code || (!selectedLocation ? zipCode : null);
      const address = location.street_address && location.city && location.state
        ? { street: location.street_address, city: location.city, state: location.state.toUpperCase() } : undefined;
      const establishedRate = manualRate
        ?? (!selectedLocation && profile?.organization_id
          ? await getApplicableTaxRate(resolvedContactId, profile.organization_id, zip ?? undefined) : null)
        ?? (validCustomerZip(zip) ? (await lookupTaxRateByZip(zip, address).catch(() => null))?.combined_rate : null);
      const fallback = establishedRate == null && profile?.organization_id
        ? await getDealerTaxFallback(profile.organization_id) : null;
      const finalTaxRate = establishedRate ?? fallback?.rate;
      if (!await confirmCustomerInformation(resolvedContactId, {
        location: selectedLocation, rate: finalTaxRate, fallback: !!fallback,
        onAddressSaved: updated => {
          setZipCode(updated.zip_code ?? '');
          if (selectedLocation) setSelectedLocation({ ...selectedLocation, ...updated });
          else setSelectedResult({ ...selectedResult, zip_code: updated.zip_code ?? null });
        },
      })) return;
      if (finalTaxRate == null) throw new Error(missingDealerTaxRate);

      const { data: proposal, error: proposalError } = await supabase
        .from('proposals')
        .insert({
          company_id: companySettings.id,
          contact_id: resolvedContactId,
          lead_id: resolvedLeadId,
          customer_location_id: selectedResult.source === 'contact' ? selectedLocation?.id || null : null,
          title,
          status: 'designing',
          tax_rate: finalTaxRate,
          jobsite_address: fallback?.address.street ?? location.street_address,
          jobsite_city: fallback?.address.city ?? location.city,
          jobsite_state: fallback?.address.state ?? location.state,
          jobsite_zip: fallback?.address.zip ?? zip,
          tax_environment: taxEnvironment,
          tax_project_type: taxProjectType,
          deposit_percent: depositPercent,
          created_by: selectedSalesRep || profile?.id,
          designer_id: selectedDesigner || null,
          office_id: userOffices?.office_id || null
        })
        .select()
        .single();

      if (proposalError) {
        console.error('Proposal insert error:', proposalError);
        throw proposalError;
      }

      notify('Proposal created!', { theme: 'violet', tone: 'success' });
      onCreated(proposal.id, prefill?.rooms);
    } catch (error: any) {
      console.error('Error creating proposal:', error);
      const errorMessage = error?.message || error?.toString() || 'Unknown error';
      notify(`Failed to create proposal: ${errorMessage}`, { theme: 'violet', tone: 'error' });
    } finally {
      submitting.current = false;
      setCreating(false);
    }
  }

  const effectiveZip = selectedLocation?.zip_code || selectedResult?.zip_code || zipCode;
  const needsZip = selectedResult && !validCustomerZip(selectedLocation?.zip_code || selectedResult.zip_code);
  const isLeadSelected = selectedResult?.source === 'lead';

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 overflow-y-auto overscroll-contain p-0 sm:p-4">
      <div className="bg-gray-800 rounded-none sm:rounded-lg shadow-xl w-full max-w-full sm:max-w-2xl mx-auto min-h-full sm:min-h-0 flex flex-col">
        <div className="flex items-center justify-between p-3 sm:p-4 border-b border-gray-700 flex-shrink-0">
          <h2 className="text-lg sm:text-xl font-bold text-white">{review.selected ? "Review existing record" : "Create New Proposal"}</h2>
          <button onClick={review.selected ? review.close : onClose} aria-label={review.selected ? "Return to form" : "Close proposal form"} className="text-gray-400 hover:text-white flex-shrink-0">
            <X size={20} className="sm:hidden" />
            <X size={24} className="hidden sm:block" />
          </button>
        </div>

        <div role={review.selected ? "dialog" : undefined} aria-label="Review existing record" onKeyDown={event => {
          if (review.selected && event.key === 'Escape') { event.stopPropagation(); review.close(); }
        }}>
          <DuplicateContactDetails review={review} onUse={record => {
            if (!leadIdentity) return;
            setChosenLeadContact({ leadId: leadIdentity.id, id: record.id, name: record.contact_name || record.company_name || 'Existing contact' });
            review.close();
            requestAnimationFrame(() => document.getElementById('proposal-create-contact-choice')?.focus());
          }} />
        </div>
        <div hidden={Boolean(review.selected)}>
        <div className="flex-1 p-3 sm:p-4 space-y-3">
          {prefill && (
            <div className="flex items-center gap-2 px-3 py-2 bg-blue-900/40 border border-blue-700/50 rounded-lg">
              <Sparkles className="w-4 h-4 text-blue-400 flex-shrink-0" />
              <p className="text-xs text-blue-300">Form pre-filled by AI — review and save when ready</p>
            </div>
          )}

          <div>
            <label className="block text-xs sm:text-sm font-medium text-gray-300 mb-1.5 sm:mb-2">
              Proposal Title *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Enter proposal title"
              className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {(profile?.role === 'admin' || (profile as any)?.can_edit_contact_assignments) && salesReps.length > 0 && (
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-300 mb-1.5 sm:mb-2">
                Assign To (Sales Rep) *
              </label>
              <select
                value={selectedSalesRep}
                onChange={(e) => setSelectedSalesRep(e.target.value)}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {salesReps.map(rep => (
                  <option key={rep.id} value={rep.id}>
                    {rep.full_name} ({rep.role})
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-400 mt-0.5">Select which sales rep this proposal should be assigned to</p>
            </div>
          )}

          <div>
            <label htmlFor="proposal-designer" className="block text-sm font-medium text-gray-300 mb-2">Designer</label>
            <select id="proposal-designer" value={selectedDesigner} onChange={e=>setSelectedDesigner(e.target.value)}
              className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm">
              <option value="">Not assigned</option>
              {designers.map(person=><option key={person.id} value={person.id}>{person.full_name}{person.id===(selectedSalesRep || profile?.id) ? ' (Sales Rep)' : ''}</option>)}
            </select>
            {designerError && <p role="alert" className="text-sm text-amber-400">{designerError}</p>}
            <p className="text-xs text-gray-400 mt-1">Select the employee responsible for the design, including the sales rep for self-designed proposals.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-300 mb-1.5 sm:mb-2">
                Environment *
              </label>
              <select
                value={taxEnvironment}
                onChange={(e) => setTaxEnvironment(e.target.value as 'residential' | 'commercial')}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="residential">Residential</option>
                <option value="commercial">Commercial</option>
              </select>
            </div>

            <div>
              <label className="block text-xs sm:text-sm font-medium text-gray-300 mb-1.5 sm:mb-2">
                Project Type *
              </label>
              <select
                value={taxProjectType}
                onChange={(e) => setTaxProjectType(e.target.value)}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {projectTypes.map(type => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedResult && (
            <TaxExemptionCertificateRequest
              recipientId={selectedResult.id}
              source={selectedResult.source}
              email={selectedResult.email}
            />
          )}

          {chosenContact ? (
            <p className="text-sm text-primary">Using {chosenContact.name}.{' '}
              <button id="proposal-create-contact-choice" type="button" className="underline" onClick={() => setChosenLeadContact(null)}>Change choice</button>
            </p>
          ) : <DuplicateContactWarning review={review} disabled={creating} continueLabel="Continue with lead" />}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Select Contact or Lead *
            </label>

            {selectedResult ? (
              <>
                <div className={`p-3 rounded-lg border ${isLeadSelected ? 'bg-amber-900/20 border-amber-600/50' : 'bg-gray-900 border-gray-700'}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {isLeadSelected && (
                        <span className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                          <UserPlus size={11} />
                          Lead
                        </span>
                      )}
                      <div>
                        <div className="font-semibold text-white">{selectedResult.contact_name}</div>
                        {selectedResult.company_name && (
                          <div className="text-sm text-gray-400">{selectedResult.company_name}</div>
                        )}
                        {selectedResult.email && (
                          <div className="text-sm text-gray-400">{selectedResult.email}</div>
                        )}
                      </div>
                    </div>
                    {!contactId && !initialLeadId && (
                      <button
                        onClick={() => { setSelectedResult(null); setSelectedLocation(null); setZipCode(''); setTaxRate(null); setTaxLookupStatus('idle'); }}
                        className="text-gray-400 hover:text-white text-sm"
                      >
                        Change
                      </button>
                    )}
                  </div>
                </div>

                {!isLeadSelected && (
                  <div className="mt-2">
                    <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-gray-300 sm:text-sm"><MapPin className="h-4 w-4 text-blue-400" /> Location / Department</div>
                    <CustomerLocationSelector
                      customerContactId={selectedResult.id}
                      value={selectedLocation?.id || null}
                      onChange={(location) => {
                        setSelectedLocation(location);
                        if (location?.zip_code) {
                          setTaxRate(null);
                          setTaxLookupStatus('idle');
                          void lookupTaxRate(location.zip_code);
                        }
                      }}
                    />
                    <p className="mt-0.5 text-xs text-gray-500">Optional. Identifies the specific building, site, or department.</p>
                  </div>
                )}

                {isLeadSelected && (
                  <div className="mt-2 flex items-start gap-2 px-3 py-2 bg-amber-900/20 border border-amber-600/30 rounded-lg">
                    <UserPlus className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                    <p className="text-xs text-amber-300">
                      Creating this proposal uses the linked Contact and removes this Lead from active Leads. If no Contact is linked, one will be matched or created. Lead history is preserved.
                    </p>
                  </div>
                )}

                {needsZip && (
                  <div className="mt-2 p-3 bg-amber-900/30 border border-amber-600 rounded-lg">
                    <div className="flex items-start gap-3">
                      <AlertCircle className="text-amber-500 flex-shrink-0 mt-0.5" size={20} />
                      <div className="flex-1">
                        <div className="text-sm font-medium text-amber-500 mb-2">ZIP Code Required</div>
                        <div className="text-sm text-amber-200 mb-3">
                          Add a ZIP to look up the local tax rate, or continue using the applicable dealer rate.
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={zipCode}
                            onChange={(e) => setZipCode(e.target.value)}
                            placeholder="Enter ZIP code"
                            maxLength={10}
                            className="flex-1 px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          />
                          <button
                            onClick={async () => {
                              if (!zipCode.trim()) return;
                              if (selectedResult.source === 'contact') {
                                await updateContactZipCode();
                              } else {
                                lookupTaxRate(zipCode.trim());
                              }
                            }}
                            disabled={updatingZip || !zipCode.trim()}
                            className="w-full sm:w-auto px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded-lg font-medium text-sm whitespace-nowrap"
                          >
                            {updatingZip ? 'Saving...' : isLeadSelected ? 'Use ZIP' : 'Add ZIP'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {selectedResult && (
                  <div className="mt-2 p-3 bg-gray-900 border border-gray-700 rounded-lg">
                    <div className="flex items-start gap-2">
                      <DollarSign className="text-green-500 flex-shrink-0 mt-0.5" size={18} />
                      <div className="flex-1">
                        <div className="text-sm font-medium text-gray-300 mb-1"><SalesTaxLabel /> {effectiveZip && <span className="font-normal text-gray-500">· ZIP {effectiveZip}</span>}</div>

                        {taxLookupStatus === 'loading' && (
                          <div className="flex items-center gap-2 text-gray-400 text-sm">
                            <div className="animate-spin rounded-full h-4 w-4 border-2 border-gray-400 border-t-transparent"></div>
                            Looking up tax rate...
                          </div>
                        )}

                        {taxLookupStatus === 'success' && taxRate !== null && (
                          <div className="text-green-400 font-semibold text-base">
                            {formatTaxRate(taxRate)}
                          </div>
                        )}

                        {(taxLookupStatus === 'failed' || !effectiveZip) && (
                          <div className="space-y-2">
                            <div className="text-amber-400 text-sm">{taxLookupError}</div>
                            <div>
                              <label className="block text-xs text-gray-400 mb-1">Enter Tax Rate Manually (%)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max="100"
                                value={manualTaxRate}
                                onChange={(e) => setManualTaxRate(e.target.value)}
                                placeholder="e.g., 8.25"
                                className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-green-500"
                              />
                            </div>
                          </div>
                        )}

                        {taxLookupError && taxLookupStatus === 'success' && (
                          <div className="text-amber-400 text-xs mt-1">{taxLookupError}</div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="relative mb-3">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={20} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search contacts and leads..."
                    className="w-full pl-10 pr-4 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {searchQuery.trim() && <div className="space-y-1 border border-gray-700 rounded-lg p-2">
                  {loading ? (
                    <div className="flex items-center justify-center gap-2 text-gray-400 py-4 text-sm">
                      <div className="animate-spin rounded-full h-4 w-4 border-2 border-gray-500 border-t-white"></div>
                      Searching...
                    </div>
                  ) : searchError ? (
                    <div role="alert" className="text-red-300 py-4 text-sm">{searchError}</div>
                  ) : searchResults.length === 0 ? (
                    <div className="text-center text-gray-400 py-4 text-sm">No contacts or leads found</div>
                  ) : (
                    searchResults.slice(0, 4).map(result => (
                      <button
                        key={`${result.source}-${result.id}`}
                        onClick={() => {
                          setSelectedResult(result);
                          setSelectedLocation(null);
                          if (!title) setTitle(`Proposal for ${result.contact_name}`);
                          setZipCode(result.zip_code || '');
                          if (result.zip_code) lookupTaxRate(result.zip_code);
                        }}
                        className="w-full text-left px-2 py-1.5 bg-gray-900 hover:bg-gray-750 rounded-lg transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          {result.source === 'lead' && (
                            <span className="flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                              <UserPlus size={10} />
                              Lead
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">{result.contact_name}</div>
                            {result.company_name && result.company_name !== result.contact_name && (
                              <div className="text-sm text-gray-400 truncate">{result.company_name}</div>
                            )}
                            <div className="text-xs text-gray-400 truncate">{[result.email, result.phone, result.zip_code].filter(Boolean).join(" · ")}</div>
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                  {searchResults.length > 4 && <p className="text-xs text-gray-400 px-2">More matches available. Keep typing to narrow results.</p>}
                </div>}
              </>
            )}
          </div>
        </div>

        <div className="p-3 sm:p-4 border-t border-gray-700 flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 flex-shrink-0">
          <button
            onClick={onClose}
            className="w-full sm:w-auto px-4 sm:px-6 py-2.5 bg-gray-700 hover:bg-gray-600 text-white rounded-lg font-medium text-sm"
          >
            Cancel
          </button>
          <button
            onClick={handleCreate}
            disabled={creating || !selectedResult || !title || taxLookupStatus === 'loading'}
            className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded-lg font-medium text-sm"
          >
            {creating ? 'Creating...' : taxLookupStatus === 'loading' ? 'Looking up tax rate...' : 'Create Proposal'}
          </button>
        </div>
        </div>
      </div>


    </div>
  );
}

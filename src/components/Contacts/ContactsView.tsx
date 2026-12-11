import { useState, useEffect, useRef, useCallback } from 'react';
import { Users, Plus, Search, ArrowRight, Lock, Camera, Shield, Target, Sparkles, UserCheck, Flame, Thermometer, HelpCircle, X, Building2, ChevronRight, Filter, Settings, AlertCircle, RotateCw } from 'lucide-react';
import { notify } from '../../lib/feedback';
import { supabase } from '../../lib/supabase';
import { Contact } from '../../lib/types';
import { ContactForm } from './ContactForm';
import { ContactDetail } from './ContactDetail';
import { useAuth } from '../../contexts/AuthContext';
import { readContactHistoryFilter, type ContactHistoryFilter } from '../../lib/contactHistoryFilters';

interface ContactsViewProps {
  onNavigateToProposal?: (proposalId: string) => void;
  onNavigateToInvoices?: (contactId: string) => void;
}

interface ContactRow {
  id: string;
  contact_name: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  contact_type: string | null;
  temperature: string | null;
  portal_access_enabled: boolean | null;
  business_card_photo: string | null;
  last_contact_date: string | null;
  next_follow_up: string | null;
  assigned_to: string | null;
  office_id: string | null;
  assigned_rep_name: string;
  office_name: string;
  balance_due: number;
  tags: { id: string; tag: string; color: string }[];
}

type ColumnKey = 'name' | 'phone' | 'email' | 'balance' | 'lastContact' | 'nextFollowUp' | 'assignedRep' | 'office';

const DEFAULT_COLUMNS: Record<ColumnKey, boolean> = {
  name: true,
  phone: true,
  email: true,
  balance: true,
  lastContact: true,
  nextFollowUp: true,
  assignedRep: true,
  office: true,
};

const COLUMN_LABELS: Record<ColumnKey, string> = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  balance: 'Balance Due',
  lastContact: 'Last Contact',
  nextFollowUp: 'Next Follow-up',
  assignedRep: 'Assigned Rep',
  office: 'Office',
};

const LOAD_TIMEOUT_MS = 15000;

export function ContactsView({ onNavigateToProposal, onNavigateToInvoices }: ContactsViewProps) {
  const { profile, loading: authLoading } = useAuth();
  const canEdit = profile?.can_edit_contacts ?? true;
  const [monitoringIds,setMonitoringIds]=useState<string[]>([]);
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showContactForm, setShowContactForm] = useState(false);
  const [selectedContact, setSelectedContact] = useState<{ contact: Contact; historyFilter?: ContactHistoryFilter } | null>(null);
  const [viewFilter, setViewFilter] = useState<'my' | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'customer' | 'prospect' | 'lead'>('all');
  const [typeCounts, setTypeCounts] = useState({ all: 0, customer: 0, prospect: 0, lead: 0 });
  const [temperatureFilter, setTemperatureFilter] = useState<'all' | 'on_fire' | 'hot' | 'warm' | 'cold'>('all');
  const [temperatureCounts, setTemperatureCounts] = useState({ on_fire: 0, hot: 0, warm: 0, cold: 0 });
  const [showContactTypesHelp, setShowContactTypesHelp] = useState(false);
  const [_totalCount, setTotalCount] = useState(0);
  const [displayLimit, setDisplayLimit] = useState(50);
  const [searchLoading, setSearchLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showColumnSettings, setShowColumnSettings] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Record<ColumnKey, boolean>>(() => {
    try {
      const saved = localStorage.getItem('contacts_column_visibility');
      if (saved) return { ...DEFAULT_COLUMNS, ...JSON.parse(saved), name: true };
    } catch { /* ignore */ }
    return DEFAULT_COLUMNS;
  });

  useEffect(() => {
    if (!showFilters && !showColumnSettings) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowFilters(false);
        setShowColumnSettings(false);
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [showFilters, showColumnSettings]);

  const hasLoadedOnce = useRef(false);
  const currentRequestId = useRef(0);
  const contactRequestId = useRef(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const savedTypeFilter = params.get('type') || localStorage.getItem('contactTypeFilter') || 'all';
    const loadLocationContact = () => {
      const locationParams = new URLSearchParams(window.location.search);
      const contactId = locationParams.get('contactId');
      if (contactId) void loadContactById(contactId, readContactHistoryFilter(locationParams));
      else {
        contactRequestId.current += 1;
        setSelectedContact(null);
      }
    };
    loadLocationContact();
    window.addEventListener('popstate', loadLocationContact);

    if (savedTypeFilter === 'customer' || savedTypeFilter === 'prospect' || savedTypeFilter === 'lead') {
      setTypeFilter(savedTypeFilter);
    }
    return () => {
      window.removeEventListener('popstate', loadLocationContact);
      contactRequestId.current += 1;
    };
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!profile) {
      if (!authLoading) setLoading(false);
      return;
    }
    setDisplayLimit(50);
    loadContacts(50, searchQuery);
  }, [profile, viewFilter, typeFilter, temperatureFilter]);

  useEffect(() => {
    if (authLoading || !profile) return;
    const timer = setTimeout(() => {
      setDisplayLimit(50);
      loadContacts(50, searchQuery, true);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadContacts = useCallback(async (limit: number = 50, search: string = '', isSearch: boolean = false) => {
    if (!profile) {
      if (!authLoading) setLoading(false);
      return;
    }

    if (isSearch) {
      setSearchLoading(true);
    } else {
      setLoading(true);
    }
    setLoadError(false);

    const requestId = ++currentRequestId.current;

    const timeoutId = setTimeout(() => {
      if (requestId === currentRequestId.current) {
        setLoading(false);
        setSearchLoading(false);
        setLoadError(true);
      }
    }, LOAD_TIMEOUT_MS);

    try {
      const countsPromise = supabase.rpc('get_contact_counts', {
        p_view_filter: viewFilter,
        p_user_id: viewFilter === 'my' ? profile.id : null,
      });
      const contactsResult = await supabase.rpc('get_contacts_with_balance', {
        p_limit: limit,
        p_search: search.trim(),
        p_type_filter: typeFilter,
        p_temperature_filter: temperatureFilter,
        p_view_filter: viewFilter,
        p_user_id: viewFilter === 'my' ? profile.id : null,
      });

      if (requestId !== currentRequestId.current) return;
      if (contactsResult.error) throw contactsResult.error;

      const data = contactsResult.data as { contacts: ContactRow[]; total: number } | null;
      setContacts(data?.contacts ?? []);
      setMonitoringIds([]);
      const ids=(data?.contacts??[]).map(c=>c.id);
      if(ids.length) void Promise.resolve(supabase.rpc('contact_monitoring_indicators',{p_contact_ids:ids})).then(({data,error})=>{
        if(!error && requestId===currentRequestId.current) setMonitoringIds((data??[]) as string[]);
      }).catch(()=>{});
      setTotalCount(data?.total ?? 0);

      void Promise.resolve(countsPromise).then(({ data: counts, error }) => {
        if (error || requestId !== currentRequestId.current || !counts) return;
        const typedCounts = counts as Record<string, number>;
        setTypeCounts({
          all: typedCounts.total ?? 0,
          customer: typedCounts.customers ?? 0,
          prospect: typedCounts.prospects ?? 0,
          lead: typedCounts.leads ?? 0,
        });
        setTemperatureCounts({
          on_fire: typedCounts.on_fire ?? 0,
          hot: typedCounts.hot ?? 0,
          warm: typedCounts.warm ?? 0,
          cold: typedCounts.cold ?? 0,
        });
      }).catch((error: unknown) => {
        console.error('Error loading contact counts:', error);
      });

      localStorage.setItem('contactTypeFilter', typeFilter);
      hasLoadedOnce.current = true;
    } catch (error) {
      if (requestId !== currentRequestId.current) return;
      console.error('Error loading contacts:', error);
      setLoadError(true);
    } finally {
      if (requestId === currentRequestId.current) {
        clearTimeout(timeoutId);
        setLoading(false);
        setSearchLoading(false);
      }
    }
  }, [profile, authLoading, viewFilter, typeFilter, temperatureFilter]);

  async function loadContactById(contactId: string, historyFilter?: ContactHistoryFilter) {
    const requestId = ++contactRequestId.current;
    try {
      const { data: contactData, error } = await supabase
        .from('contacts')
        .select(`
          *,
          tags:contact_tags(*),
          creator:profiles!contacts_created_by_fkey(id, full_name),
          assigned_rep:profiles!contacts_assigned_to_fkey(id, full_name),
          office:company_offices(id, office_name)
        `)
        .eq('id', contactId)
        .single();

      if (requestId !== contactRequestId.current) return;
      if (error) throw error;
      if (contactData) {
        setSelectedContact({ contact: contactData, historyFilter });
      }
    } catch (error) {
      if (requestId !== contactRequestId.current) return;
      console.error('Error loading contact:', error);
      notify('Could not load the contact profile.', { tone: 'error' });
      const url = new URL(window.location.href);
      url.searchParams.delete('contactId');
      url.searchParams.delete('contactHistory');
      window.history.replaceState({}, '', url);
    }
  }

  function selectContact(contact: ContactRow) {
    openContact(contact.id);
  }

  function openContact(contactId: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('contactId', contactId);
    url.searchParams.delete('contactHistory');
    window.history.pushState({}, '', url);
    void loadContactById(contactId);
  }

  function clearSelectedContact() {
    contactRequestId.current += 1;
    setSelectedContact(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('contactId');
    url.searchParams.delete('contactHistory');
    window.history.replaceState({}, '', url);
  }

  const getDisplayName = (contact: ContactRow) => {
    if (contact.contact_type === 'business') {
      return contact.company_name || contact.contact_name;
    } else {
      if (contact.last_name && contact.first_name) {
        return `${contact.last_name}, ${contact.first_name}`;
      } else if (contact.last_name) {
        return contact.last_name;
      } else if (contact.first_name) {
        return contact.first_name;
      } else {
        return contact.contact_name;
      }
    }
  };

  const getContactType = (contact: ContactRow): 'customer' | 'prospect' | 'lead' => {
    if (contact.contact_type === 'lead') return 'lead';
    if (contact.contact_type === 'prospect') return 'prospect';
    return 'customer';
  };

  const getTemperatureConfig = (temperature: string) => {
    switch (temperature) {
      case 'on_fire':
        return { icon: Flame, label: 'On Fire', bgColor: 'bg-orange-100', textColor: 'text-orange-700', borderColor: 'border-orange-300' };
      case 'hot':
        return { icon: Thermometer, label: 'Hot', bgColor: 'bg-red-100', textColor: 'text-red-700', borderColor: 'border-red-300' };
      case 'warm':
        return { icon: Thermometer, label: 'Warm', bgColor: 'bg-yellow-100', textColor: 'text-yellow-700', borderColor: 'border-yellow-300' };
      case 'cold':
        return { icon: Thermometer, label: 'Cold', bgColor: 'bg-blue-100', textColor: 'text-blue-700', borderColor: 'border-blue-300' };
      default:
        return { icon: Thermometer, label: 'Warm', bgColor: 'bg-yellow-100', textColor: 'text-yellow-700', borderColor: 'border-yellow-300' };
    }
  };

  const handleTypeFilterChange = (newFilter: 'all' | 'customer' | 'prospect' | 'lead') => {
    setTypeFilter(newFilter);
    if (newFilter === 'customer' || newFilter === 'all') {
      setTemperatureFilter('all');
    }
    const url = new URL(window.location.href);
    if (newFilter === 'all') {
      url.searchParams.delete('type');
    } else {
      url.searchParams.set('type', newFilter);
    }
    window.history.pushState({}, '', url);
  };

  const formatCurrency = (amount: number): string => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount);
  };

  const toggleColumn = (key: ColumnKey) => {
    if (key === 'name') return;
    const updated = { ...visibleColumns, [key]: !visibleColumns[key] };
    setVisibleColumns(updated);
    localStorage.setItem('contacts_column_visibility', JSON.stringify(updated));
  };

  const personContacts = contacts.filter(c => c.contact_type !== 'business');
  const businessContacts = contacts.filter(c => c.contact_type === 'business');

  if (selectedContact) {
    return (
      <ContactDetail
        key={`${selectedContact.contact.id}:${selectedContact.historyFilter ?? 'overview'}`}
        contact={selectedContact.contact}
        initialHistoryFilter={selectedContact.historyFilter}
        canEdit={canEdit}
        onBack={() => {
          clearSelectedContact();
          loadContacts(displayLimit, searchQuery);
        }}
        onConverted={() => {
          clearSelectedContact();
          loadContacts(displayLimit, searchQuery);
        }}
        onNavigateToProposal={onNavigateToProposal}
      />
    );
  }

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-secondary">Loading contacts...</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center max-w-sm">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-primary mb-2">Taking longer than expected</h3>
          <p className="text-sm text-secondary mb-4">The contacts list is taking too long to load. This is usually a temporary issue.</p>
          <button
            onClick={() => loadContacts(displayLimit, searchQuery)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-blue-600 text-primary rounded-md hover:bg-blue-700 transition-colors font-medium"
          >
            <RotateCw className="w-4 h-4" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-semibold text-primary">Contacts</h1>
          {canEdit ? (
            <button
              onClick={() => setShowContactForm(true)}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1.5 text-sm bg-blue-600 text-primary rounded-md hover:bg-blue-700 active:bg-blue-800 transition-colors font-medium flex-shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">New Contact</span>
              <span className="sm:hidden">New</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1 px-3 py-1.5 text-muted text-xs bg-surface rounded-md flex-shrink-0">
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">View Only</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            {searchLoading ? (
              <div className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
            )}
            <input
              type="text"
              aria-label="Search contacts"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                typeFilter === 'all' ? 'Search contacts...' :
                typeFilter === 'customer' ? 'Search customers...' :
                typeFilter === 'prospect' ? 'Search prospects...' : 'Search leads...'
              }
              className="w-full min-h-[44px] pl-9 pr-3 py-1.5 text-base sm:text-sm bg-surface text-primary placeholder:text-muted border border-strong rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all"
            />
          </div>


          <div className="relative shrink-0">
            <button type="button" aria-label="Filters" title="Filters" aria-expanded={showFilters} onClick={() => { setShowFilters(!showFilters); setShowColumnSettings(false); }} className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-strong bg-canvas text-secondary hover:bg-surface ${viewFilter !== 'all' || typeFilter !== 'all' || temperatureFilter !== 'all' ? 'ring-2 ring-blue-500' : ''}`}>
              <Filter className="w-5 h-5" />
            </button>
            {showFilters && <>
              <div className="fixed inset-0 z-40 bg-black/30 sm:bg-transparent" onClick={() => setShowFilters(false)} />
              <section aria-label="Contact filters" className="fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-xl border border-subtle bg-canvas p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-2rem)] sm:rounded-lg">
                <div className="flex items-center justify-between mb-3"><h2 className="font-semibold text-primary">Filters</h2><button type="button" aria-label="Close filters" onClick={() => setShowFilters(false)} className="p-2"><X className="w-5 h-5" /></button></div>
                <p className="text-xs text-muted mb-2">Assigned contacts</p>
          <div className="inline-flex rounded-md border border-strong bg-canvas p-0.5 flex-shrink-0">
            <button
              onClick={() => setViewFilter('my')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-all ${
                viewFilter === 'my' ? 'bg-blue-600 text-primary shadow-sm' : 'text-secondary hover:text-primary hover:bg-surface'
              }`}
            >
              Mine
            </button>
            <button
              onClick={() => setViewFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-all ${
                viewFilter === 'all' ? 'bg-blue-600 text-primary shadow-sm' : 'text-secondary hover:text-primary hover:bg-surface'
              }`}
            >
              All
            </button>
          </div>


                <p className="text-xs text-muted mt-4 mb-2">Contact type and temperature</p>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => handleTypeFilterChange('all')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md font-medium transition-all ${
              typeFilter === 'all' ? 'bg-elevated text-primary' : 'bg-surface text-secondary hover:bg-elevated'
            }`}
          >
            All
            <span className={`ml-0.5 text-xs ${typeFilter === 'all' ? 'text-muted' : 'text-muted'}`}>
              {typeCounts.all}
            </span>
          </button>

          <button
            onClick={() => handleTypeFilterChange('customer')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md font-medium transition-all ${
              typeFilter === 'customer' ? 'bg-green-600 text-primary' : 'bg-surface text-secondary hover:bg-elevated'
            }`}
          >
            <UserCheck className="w-3 h-3" />
            <span className="inline">Customers</span>
            
          </button>

          <button
            onClick={() => handleTypeFilterChange('prospect')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md font-medium transition-all ${
              typeFilter === 'prospect' ? 'bg-blue-600 text-primary' : 'bg-surface text-secondary hover:bg-elevated'
            }`}
          >
            <Target className="w-3 h-3" />
            <span className="inline">Prospects</span>
            
            <span className={`ml-0.5 text-xs ${typeFilter === 'prospect' ? 'text-blue-200' : 'text-muted'}`}>
              {typeCounts.prospect}
            </span>
          </button>

          <button
            onClick={() => handleTypeFilterChange('lead')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md font-medium transition-all ${
              typeFilter === 'lead' ? 'bg-amber-600 text-primary' : 'bg-surface text-secondary hover:bg-elevated'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Leads
            <span className={`ml-0.5 text-xs ${typeFilter === 'lead' ? 'text-amber-200' : 'text-muted'}`}>
              {typeCounts.lead}
            </span>
          </button>

          <button
            onClick={() => { setShowFilters(false); setShowContactTypesHelp(true); }}
            className="p-1 text-muted hover:text-secondary rounded transition-all"
            title="Learn about contact types"
            aria-label="Learn about contact types"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          {(typeFilter === 'prospect' || typeFilter === 'lead') && (
            <>
              <div className="w-px h-4 bg-elevated mx-0.5" />
              <button
                onClick={() => setTemperatureFilter('all')}
                className={`px-2 py-1 text-xs rounded-md font-medium transition-all ${
                  temperatureFilter === 'all' ? 'bg-elevated text-primary' : 'bg-surface text-muted hover:bg-elevated'
                }`}
              >
                All Temp
              </button>
              <button
                onClick={() => setTemperatureFilter('on_fire')}
                disabled={temperatureCounts.on_fire === 0}
                className={`inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded-md font-medium transition-all ${
                  temperatureFilter === 'on_fire' ? 'bg-orange-600 text-primary' :
                  temperatureCounts.on_fire === 0 ? 'bg-surface text-muted cursor-not-allowed' : 'bg-attentionSoft text-attention hover:bg-elevated'
                }`}
              >
                <Flame className="w-3 h-3" />
                <span>On fire</span>
                {temperatureCounts.on_fire > 0 && <span>{temperatureCounts.on_fire}</span>}
              </button>
              <button
                onClick={() => setTemperatureFilter('hot')}
                disabled={temperatureCounts.hot === 0}
                className={`inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded-md font-medium transition-all ${
                  temperatureFilter === 'hot' ? 'bg-red-600 text-primary' :
                  temperatureCounts.hot === 0 ? 'bg-surface text-muted cursor-not-allowed' : 'bg-dangerSoft text-danger hover:bg-elevated'
                }`}
              >
                <Thermometer className="w-3 h-3" />
                <span className="inline">Hot</span>
                {temperatureCounts.hot > 0 && <span>{temperatureCounts.hot}</span>}
              </button>
              <button
                onClick={() => setTemperatureFilter('warm')}
                disabled={temperatureCounts.warm === 0}
                className={`inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded-md font-medium transition-all ${
                  temperatureFilter === 'warm' ? 'bg-amber-700 text-primary' :
                  temperatureCounts.warm === 0 ? 'bg-surface text-muted cursor-not-allowed' : 'bg-warningSoft text-warning hover:bg-elevated'
                }`}
              >
                <Thermometer className="w-3 h-3" />
                <span className="inline">Warm</span>
                {temperatureCounts.warm > 0 && <span>{temperatureCounts.warm}</span>}
              </button>
              <button
                onClick={() => setTemperatureFilter('cold')}
                disabled={temperatureCounts.cold === 0}
                className={`inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded-md font-medium transition-all ${
                  temperatureFilter === 'cold' ? 'bg-blue-600 text-primary' :
                  temperatureCounts.cold === 0 ? 'bg-surface text-muted cursor-not-allowed' : 'bg-infoSoft text-info hover:bg-elevated'
                }`}
              >
                <Thermometer className="w-3 h-3" />
                <span className="inline">Cold</span>
                {temperatureCounts.cold > 0 && <span>{temperatureCounts.cold}</span>}
              </button>
            </>
          )}
        </div>

                <button type="button" onClick={() => { setViewFilter('all'); handleTypeFilterChange('all'); setTemperatureFilter('all'); }} className="mt-4 text-sm text-info">Reset filters</button>
                <button type="button" onClick={() => setShowFilters(false)} className="mt-3 w-full rounded-md bg-blue-600 py-2 text-white">Done</button>
              </section>
            </>}
          </div>
          <div className="relative shrink-0">
            <button type="button" aria-label="Page settings" title="Page settings" aria-expanded={showColumnSettings} onClick={() => { setShowColumnSettings(!showColumnSettings); setShowFilters(false); }} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-strong bg-canvas text-secondary hover:bg-surface">
              <Settings className="w-5 h-5" />
            </button>
            {showColumnSettings && <>
              <div className="fixed inset-0 z-40 bg-black/30 sm:bg-transparent" onClick={() => setShowColumnSettings(false)} />
              <section aria-label="Contact page settings" className="fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-xl border border-subtle bg-canvas p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 sm:max-w-[calc(100vw-2rem)] sm:rounded-lg">
                <div className="flex items-center justify-between mb-3"><h2 className="font-semibold text-primary">Page settings</h2><button type="button" aria-label="Close page settings" onClick={() => setShowColumnSettings(false)} className="p-2"><X className="w-5 h-5" /></button></div>
                <p className="text-xs text-muted mb-2">Visible table columns</p>
                  {(Object.keys(COLUMN_LABELS) as ColumnKey[]).map((key) => (
                    <label
                      key={key}
                      className="flex items-center gap-2 px-3 py-3 hover:bg-surface cursor-pointer text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={visibleColumns[key]}
                        disabled={key === 'name'}
                        onChange={() => toggleColumn(key)}
                        className="w-4 h-4 rounded border-strong text-blue-600 focus:ring-1 focus:ring-blue-500"
                      />
                      <span className="text-secondary">{COLUMN_LABELS[key]}{key === 'name' && <span className="ml-2 text-xs text-muted">(required)</span>}</span>
                    </label>
                  ))}

                <button type="button" onClick={() => setShowColumnSettings(false)} className="mt-3 w-full rounded-md bg-blue-600 py-2 text-white">Done</button>
              </section>
            </>}
          </div>

        </div>
        <div className="text-xs text-muted" aria-live="polite">{viewFilter === 'my' ? 'My contacts' : 'All contacts'} · {typeFilter === 'all' ? 'All types' : typeFilter} {temperatureFilter !== 'all' ? '· ' + temperatureFilter.replace('_', ' ') : ''}</div>
      </div>

      {loading && !searchLoading ? (
        <div className="text-center py-12">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
          <p className="mt-2 text-secondary">Loading contacts...</p>
        </div>
      ) : contacts.length === 0 && !searchLoading ? (
        <div className="text-center py-12 bg-surface rounded-lg border-2 border-dashed border-strong">
          <Users className="w-12 h-12 text-muted mx-auto mb-4" />
          <h3 className="text-lg font-medium text-primary mb-2">
            {searchQuery ? 'No contacts found' :
              temperatureFilter !== 'all' ? `No ${temperatureFilter.replace('_', ' ')} ${typeFilter === 'all' ? 'contacts' : typeFilter + 's'}` :
              typeFilter !== 'all' ? `No ${typeFilter}s yet` : 'No contacts yet'}
          </h3>
          <p className="text-secondary mb-4">
            {searchQuery ? 'Try adjusting your search terms' :
              temperatureFilter !== 'all' ? `No ${typeFilter === 'all' ? 'prospects or leads' : typeFilter + 's'} match the "${temperatureFilter.replace('_', ' ')}" temperature filter` :
              typeFilter !== 'all' ? `No ${typeFilter}s match your current filters` : 'Create your first contact to get started'}
          </p>
          {(viewFilter !== 'all' || temperatureFilter !== 'all' || typeFilter !== 'all') && (
            <button
              onClick={() => { setViewFilter('all'); handleTypeFilterChange('all'); setTemperatureFilter('all'); }}
              className="text-sm text-blue-600 hover:text-blue-800 font-medium"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="bg-canvas rounded-lg border border-subtle overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-surface border-b border-subtle">
                    {visibleColumns.name && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider">Name</th>
                    )}
                    {visibleColumns.phone && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden md:table-cell">Phone</th>
                    )}
                    {visibleColumns.email && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden md:table-cell">Email</th>
                    )}
                    {visibleColumns.balance && (
                      <th className="px-3 py-2 text-right text-xs font-semibold text-muted uppercase tracking-wider hidden sm:table-cell">Balance</th>
                    )}
                    {visibleColumns.lastContact && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden xl:table-cell">Last Contact</th>
                    )}
                    {visibleColumns.nextFollowUp && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden xl:table-cell">Next Follow-up</th>
                    )}
                    {visibleColumns.assignedRep && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden xl:table-cell">Rep</th>
                    )}
                    {visibleColumns.office && (
                      <th className="px-3 py-2 text-left text-xs font-semibold text-muted uppercase tracking-wider hidden xl:table-cell">Office</th>
                    )}
                    <th className="px-3 py-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {personContacts.length > 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-1 bg-surface/70 border-b border-subtle">
                        <div className="flex items-center gap-1.5">
                          <Users className="w-3 h-3 text-muted" />
                          <span className="text-xs font-semibold text-muted uppercase tracking-wider">People</span>
                          <span className="text-xs text-muted">({personContacts.length})</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {personContacts.map((contact) => (
                    <tr
                      key={contact.id}
                      onClick={() => selectContact(contact)}
                      className="hover:bg-elevated/60 cursor-pointer transition-colors"
                    >
                      {visibleColumns.name && (
                        <td className="px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                              <span className="font-semibold text-sm text-primary hover:text-accent truncate max-w-[190px] transition-colors" title={getDisplayName(contact) ?? undefined}>
                                {getDisplayName(contact)}
                              </span>
                              {contact.company_name && (
                                <span className="text-xs text-muted truncate hidden xl:inline max-w-[120px]" title={contact.company_name}>{contact.company_name}</span>
                              )}
                              {(() => {
                                const contactType = getContactType(contact);
                                const temperature = contact.temperature;
                                if (contactType === 'lead' && temperature) {
                                  const tempConfig = getTemperatureConfig(temperature);
                                  const TempIcon = tempConfig.icon;
                                  return (
                                    <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-xs font-medium ${tempConfig.bgColor} ${tempConfig.textColor} rounded-full whitespace-nowrap`}>
                                      <TempIcon className="w-2.5 h-2.5" />
                                      {tempConfig.label}
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                              {monitoringIds.includes(contact.id) && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium bg-green-100 text-green-800 rounded-full whitespace-nowrap"><Shield className="w-3 h-3"/>Monitoring</span>}
                              {contact.portal_access_enabled && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-xs font-medium bg-teal-100 text-teal-700 rounded-full whitespace-nowrap">
                                  <Shield className="w-2.5 h-2.5" />
                                  Portal
                                </span>
                              )}
                            </div>
                            {contact.business_card_photo && (
                              <Camera className="w-3.5 h-3.5 text-blue-500 flex-shrink-0"><title>{"Business card scanned"}</title></Camera>
                            )}
                          </div>
                        </td>
                      )}
                      {visibleColumns.phone && (
                        <td className="px-3 py-1.5 hidden md:table-cell whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {contact.phone ? (
                            <a href={`tel:${contact.phone}`} className="text-xs text-secondary hover:text-primary hover:underline transition-colors">{contact.phone}</a>
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.email && (
                        <td className="px-3 py-1.5 hidden md:table-cell" onClick={(e) => e.stopPropagation()}>
                          {contact.email ? (
                            <a href={`mailto:${contact.email}`} title={contact.email} className="text-xs text-secondary hover:text-primary hover:underline truncate max-w-[180px] block transition-colors">{contact.email}</a>
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.balance && (
                        <td className="px-3 py-1.5 hidden sm:table-cell text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {contact.balance_due > 0 ? (
                            onNavigateToInvoices ? (
                              <button
                                onClick={() => onNavigateToInvoices(contact.id)}
                                className="text-xs font-medium text-amber-600 hover:text-amber-700 hover:underline"
                              >
                                {formatCurrency(contact.balance_due)}
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-amber-600">{formatCurrency(contact.balance_due)}</span>
                            )
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.lastContact && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary">
                            {contact.last_contact_date ? new Date(contact.last_contact_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(contact.last_contact_date).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : <span className="text-muted">—</span>}
                          </span>
                        </td>
                      )}
                      {visibleColumns.nextFollowUp && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary">
                            {contact.next_follow_up ? new Date(contact.next_follow_up).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(contact.next_follow_up).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : <span className="text-muted">—</span>}
                          </span>
                        </td>
                      )}
                      {visibleColumns.assignedRep && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary truncate max-w-[100px] block" title={contact.assigned_rep_name || ''}>{contact.assigned_rep_name || <span className="text-muted">—</span>}</span>
                        </td>
                      )}
                      {visibleColumns.office && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary truncate max-w-[100px] block" title={contact.office_name || ''}>{contact.office_name || <span className="text-muted">—</span>}</span>
                        </td>
                      )}
                      <td className="px-3 py-1.5 text-right w-8">
                        <ChevronRight className="w-3.5 h-3.5 text-muted inline-block" />
                      </td>
                    </tr>
                  ))}
                  {businessContacts.length > 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-1 bg-surface/70 border-b border-subtle">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-3 h-3 text-muted" />
                          <span className="text-xs font-semibold text-muted uppercase tracking-wider">Businesses</span>
                          <span className="text-xs text-muted">({businessContacts.length})</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {businessContacts.map((contact) => (
                    <tr
                      key={contact.id}
                      onClick={() => selectContact(contact)}
                      className="hover:bg-elevated/60 cursor-pointer transition-colors"
                    >
                      {visibleColumns.name && (
                        <td className="px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                              <span className="font-semibold text-sm text-primary hover:text-accent truncate max-w-[190px] transition-colors" title={getDisplayName(contact) ?? undefined}>
                                {getDisplayName(contact)}
                              </span>
                              {monitoringIds.includes(contact.id) && <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium bg-green-100 text-green-800 rounded-full whitespace-nowrap"><Shield className="w-3 h-3"/>Monitoring</span>}
                              {contact.portal_access_enabled && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-xs font-medium bg-teal-100 text-teal-700 rounded-full whitespace-nowrap">
                                  <Shield className="w-2.5 h-2.5" />
                                  Portal
                                </span>
                              )}
                            </div>
                            {contact.business_card_photo && (
                              <Camera className="w-3.5 h-3.5 text-blue-500 flex-shrink-0"><title>{"Business card scanned"}</title></Camera>
                            )}
                          </div>
                        </td>
                      )}
                      {visibleColumns.phone && (
                        <td className="px-3 py-1.5 hidden md:table-cell whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {contact.phone ? (
                            <a href={`tel:${contact.phone}`} className="text-xs text-secondary hover:text-primary hover:underline transition-colors">{contact.phone}</a>
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.email && (
                        <td className="px-3 py-1.5 hidden md:table-cell" onClick={(e) => e.stopPropagation()}>
                          {contact.email ? (
                            <a href={`mailto:${contact.email}`} title={contact.email} className="text-xs text-secondary hover:text-primary hover:underline truncate max-w-[180px] block transition-colors">{contact.email}</a>
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.balance && (
                        <td className="px-3 py-1.5 hidden sm:table-cell text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {contact.balance_due > 0 ? (
                            onNavigateToInvoices ? (
                              <button
                                onClick={() => onNavigateToInvoices(contact.id)}
                                className="text-xs font-medium text-amber-600 hover:text-amber-700 hover:underline"
                              >
                                {formatCurrency(contact.balance_due)}
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-amber-600">{formatCurrency(contact.balance_due)}</span>
                            )
                          ) : (
                            <span className="text-muted text-xs">—</span>
                          )}
                        </td>
                      )}
                      {visibleColumns.lastContact && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary">
                            {contact.last_contact_date ? new Date(contact.last_contact_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(contact.last_contact_date).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : <span className="text-muted">—</span>}
                          </span>
                        </td>
                      )}
                      {visibleColumns.nextFollowUp && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary">
                            {contact.next_follow_up ? new Date(contact.next_follow_up).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(contact.next_follow_up).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : <span className="text-muted">—</span>}
                          </span>
                        </td>
                      )}
                      {visibleColumns.assignedRep && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary truncate max-w-[100px] block" title={contact.assigned_rep_name || ''}>{contact.assigned_rep_name || <span className="text-muted">—</span>}</span>
                        </td>
                      )}
                      {visibleColumns.office && (
                        <td className="px-3 py-1.5 hidden xl:table-cell whitespace-nowrap">
                          <span className="text-xs text-secondary truncate max-w-[100px] block" title={contact.office_name || ''}>{contact.office_name || <span className="text-muted">—</span>}</span>
                        </td>
                      )}
                      <td className="px-3 py-1.5 text-right w-8">
                        <ChevronRight className="w-3.5 h-3.5 text-muted inline-block" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {contacts.length >= displayLimit && (
            <div className="mt-4 text-center">
              <p className="text-xs text-muted mb-2">
                Showing first {contacts.length} contacts
                {searchQuery ? ` matching "${searchQuery}"` : ''}
              </p>
              <button
                onClick={() => {
                  const newLimit = displayLimit + 100;
                  setDisplayLimit(newLimit);
                  loadContacts(newLimit, searchQuery);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm bg-surface text-secondary rounded-md hover:bg-elevated transition-colors font-medium"
              >
                Load More
              </button>
            </div>
          )}
        </>
      )}

      {showContactForm && (
        <ContactForm
          onClose={() => setShowContactForm(false)}
          onUseExisting={openContact}
          onSuccess={(contactId) => {
            setShowContactForm(false);
            if (contactId && navigator.onLine) openContact(contactId);
            else loadContacts(displayLimit, searchQuery);
          }}
        />
      )}

      {showContactTypesHelp && (
        <ContactTypesHelpModal onClose={() => setShowContactTypesHelp(false)} />
      )}
    </div>
  );
}

function ContactTypesHelpModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <div className="bg-canvas rounded-lg w-full max-w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-subtle flex justify-between items-start">
          <div>
            <h3 className="text-lg font-semibold text-primary">Understanding Contact Types</h3>
            <p className="text-sm text-secondary mt-1">
              Learn the differences between Prospects, Leads, and Customers
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-muted hover:text-secondary transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-blue-50 border-2 border-blue-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="bg-blue-100 rounded-lg p-2">
                  <Target className="w-5 h-5 text-blue-600" />
                </div>
                <span className="font-bold text-blue-900 text-base">Prospect</span>
              </div>
              <p className="text-sm text-blue-800 leading-relaxed">
                You are pursuing them. They have not expressed interest yet. Cold outreach, referrals, and outbound targets.
              </p>
              <div className="mt-3 pt-3 border-t border-blue-200">
                <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">You initiate contact</p>
              </div>
            </div>

            <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="bg-amber-100 rounded-lg p-2">
                  <Sparkles className="w-5 h-5 text-amber-600" />
                </div>
                <span className="font-bold text-amber-900 text-base">Lead</span>
              </div>
              <p className="text-sm text-amber-800 leading-relaxed">
                They showed interest. Inbound inquiries, requests for quotes, or anyone who responded and wants something from you.
              </p>
              <div className="mt-3 pt-3 border-t border-amber-200">
                <p className="text-xs font-semibold text-amber-700 uppercase tracking-wide mb-1">They expressed interest</p>
              </div>
            </div>

            <div className="bg-green-50 border-2 border-green-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="bg-green-100 rounded-lg p-2">
                  <UserCheck className="w-5 h-5 text-green-600" />
                </div>
                <span className="font-bold text-green-900 text-base">Customer</span>
              </div>
              <p className="text-sm text-green-800 leading-relaxed">
                They purchased or have an active project. Proposal accepted, deal closed, or ongoing relationship established.
              </p>
              <div className="mt-3 pt-3 border-t border-green-200">
                <p className="text-xs font-semibold text-green-700 uppercase tracking-wide mb-1">Closed business</p>
              </div>
            </div>
          </div>

          <div className="bg-surface border border-subtle rounded-xl p-4">
            <p className="text-sm font-semibold text-primary mb-1">One status only — never both</p>
            <p className="text-sm text-secondary">
              A contact is either a Prospect, a Lead, or a Customer. These are mutually exclusive stages. A contact cannot be a lead and a prospect at the same time.
            </p>
          </div>

          <div className="border-t border-subtle pt-6">
            <h4 className="font-semibold text-primary mb-4">Typical Progression</h4>
            <div className="flex items-center gap-2 justify-center flex-wrap">
              <div className="flex flex-col items-center">
                <div className="bg-blue-100 text-blue-700 px-4 py-2 rounded-lg font-semibold text-sm border border-blue-200">
                  Prospect
                </div>
                <p className="text-xs text-muted mt-1">You reach out</p>
              </div>
              <ArrowRight className="w-5 h-5 text-muted flex-shrink-0" />
              <div className="flex flex-col items-center">
                <div className="bg-amber-100 text-amber-700 px-4 py-2 rounded-lg font-semibold text-sm border border-amber-200">
                  Lead
                </div>
                <p className="text-xs text-muted mt-1">They respond</p>
              </div>
              <ArrowRight className="w-5 h-5 text-muted flex-shrink-0" />
              <div className="flex flex-col items-center">
                <div className="bg-green-100 text-green-700 px-4 py-2 rounded-lg font-semibold text-sm border border-green-200">
                  Customer
                </div>
                <p className="text-xs text-muted mt-1">Deal closes</p>
              </div>
            </div>
          </div>

          <div className="border-t border-subtle pt-6">
            <h4 className="font-semibold text-primary mb-3">Quick Reference</h4>
            <div className="space-y-3">
              <div className="flex gap-3 p-3 bg-blue-50 rounded-lg border border-blue-100">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-blue-200 text-blue-700 flex items-center justify-center text-xs font-bold">P</div>
                <div>
                  <p className="font-medium text-primary text-sm">Prospect</p>
                  <p className="text-xs text-secondary mt-0.5">Cold call list, trade show card, referral not yet contacted, outbound campaign target</p>
                </div>
              </div>

              <div className="flex gap-3 p-3 bg-amber-50 rounded-lg border border-amber-100">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-amber-200 text-amber-700 flex items-center justify-center text-xs font-bold">L</div>
                <div>
                  <p className="font-medium text-primary text-sm">Lead</p>
                  <p className="text-xs text-secondary mt-0.5">Called in, filled out web form, responded to outreach, asked for a quote, referred by an existing customer</p>
                </div>
              </div>

              <div className="flex gap-3 p-3 bg-green-50 rounded-lg border border-green-100">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-green-200 text-green-700 flex items-center justify-center text-xs font-bold">C</div>
                <div>
                  <p className="font-medium text-primary text-sm">Customer</p>
                  <p className="text-xs text-secondary mt-0.5">Signed proposal, paid deposit, active project, completed job, or repeat business</p>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-subtle pt-4">
            <div className="bg-surface border border-subtle rounded-lg p-4">
              <p className="text-sm text-secondary">
                <span className="font-semibold">Temperature tracking</span> (On Fire, Hot, Warm, Cold) is available for both Prospects and Leads to help prioritize follow-ups. Customers do not use temperature.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 border-t border-subtle bg-surface flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-blue-600 text-primary rounded-lg hover:bg-blue-700 transition-colors font-medium"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

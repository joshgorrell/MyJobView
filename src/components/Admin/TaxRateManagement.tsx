import { notify } from '../../lib/feedback';
import React, { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabase';
import { Plus, Search, CreditCard as Edit2, Trash2, Star, MapPin, Key, Save, ExternalLink, Hash, Globe, Info, CheckCircle, AlertTriangle, BookOpen, Building2 } from 'lucide-react';
import {
  TaxJurisdiction,
  lookupTaxRateByZip,
  testTaxJarConnection,
  formatTaxRate,
  STATE_TAX_RULES,
} from '../../lib/taxCalculations';
import ConfirmModal from '../ui/ConfirmModal';

interface StateLibraryEntry {
  state_code: string;
  state_name: string;
  library_status: string;
}

export default function TaxRateManagement() {
  const [jurisdictions, setJurisdictions] = useState<TaxJurisdiction[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingJurisdiction, setEditingJurisdiction] = useState<TaxJurisdiction | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [lookupZip, setLookupZip] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [showApiKeySettings, setShowApiKeySettings] = useState(false);
  const [showNexusSettings, setShowNexusSettings] = useState(false);
  const [taxjarApiKey, setTaxjarApiKey] = useState('');
  const [hasTaxjarApiKey, setHasTaxjarApiKey] = useState(false);
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [testingApiKey, setTestingApiKey] = useState(false);
  const [apiKeyUpdatedAt, setApiKeyUpdatedAt] = useState<string | null>(null);
  const [nexusStates, setNexusStates] = useState<string[]>(['KS']);
  const [nexusStatuses, setNexusStatuses] = useState<Record<string, string>>({});
  const [savingNexus, setSavingNexus] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeRulesState, setActiveRulesState] = useState<string | null>(null);
  const [activeRulesEnv, setActiveRulesEnv] = useState<'residential' | 'commercial'>('residential');
  const [taxOriginMethod, setTaxOriginMethod] = useState<'corporate' | 'assigned_office'>('corporate');
  const [savingTaxOrigin, setSavingTaxOrigin] = useState(false);
  const [allStates, setAllStates] = useState<StateLibraryEntry[]>([]);

  useEffect(() => {
    loadJurisdictions();
    loadSettings();
    loadStateLibrary();
  }, []);

  async function loadStateLibrary() {
    try {
      const { data, error } = await supabase
        .from('state_library_index')
        .select('state_code, state_name, library_status')
        .order('state_code');
      if (error) throw error;
      setAllStates(data || []);
    } catch (error) {
      console.error('Error loading state library:', error);
    }
  }

  async function loadJurisdictions() {
    try {
      const { data, error } = await supabase
        .from('tax_jurisdictions')
        .select('*')
        .order('is_default', { ascending: false })
        .order('state')
        .order('city');

      if (error) throw error;
      setJurisdictions(data || []);
    } catch (error) {
      console.error('Error loading tax jurisdictions:', error);
    } finally {
      setLoading(false);
    }
  }

  async function deleteJurisdiction(id: string) {
    try {
      const { error } = await supabase
        .from('tax_jurisdictions')
        .delete()
        .eq('id', id);

      if (error) throw error;
      loadJurisdictions();
    } catch (error) {
      console.error('Error deleting jurisdiction:', error);
      notify('Failed to delete tax jurisdiction.', { theme: 'blue', tone: 'error' });
    }
  }

  async function loadSettings() {
    try {
      const { data: settingsData, error: settingsError } = await supabase
        .from('company_settings')
        .select('has_taxjar_api_key, taxjar_api_key_updated_at, tax_origin_method')
        .maybeSingle();

      if (settingsError) throw settingsError;
      // The stored key is never sent to the browser; leaving the field blank keeps it.
      setTaxjarApiKey('');
      setHasTaxjarApiKey(settingsData?.has_taxjar_api_key === true);
      setApiKeyUpdatedAt(settingsData?.taxjar_api_key_updated_at || null);
      if (settingsData?.tax_origin_method) setTaxOriginMethod(settingsData.tax_origin_method);

      const { data: nexusData, error: nexusError } = await supabase
        .from('dealer_nexus_states')
        .select('state, nexus_status')
        .eq('is_current', true);

      if (nexusError) throw nexusError;
      if (nexusData) {
        const states: string[] = [];
        const statuses: Record<string, string> = {};
        for (const row of nexusData) {
          states.push(row.state);
          statuses[row.state] = row.nexus_status;
        }
        setNexusStates(states);
        setNexusStatuses(statuses);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  }

  async function saveApiKey() {
    setSavingApiKey(true);
    try {
      const { data: settingsData } = await supabase
        .from('company_settings')
        .select('id')
        .maybeSingle();

      if (!settingsData) throw new Error('Company settings not found');

      if (!taxjarApiKey) {
        notify('Enter a key to save, or leave this screen to keep the current one.', { theme: 'blue', tone: 'error' });
        return;
      }

      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('company_settings')
        .update({
          taxjar_api_key: taxjarApiKey,
          taxjar_api_key_updated_at: nowIso,
        })
        .eq('id', settingsData.id);

      if (error) throw error;
      setApiKeyUpdatedAt(nowIso);
      setHasTaxjarApiKey(true);
      setTaxjarApiKey('');
      notify('TaxJar API key saved successfully!', { theme: 'blue', tone: 'success' });
      setShowApiKeySettings(false);
    } catch (error) {
      console.error('Error saving API key:', error);
      notify('Failed to save API key', { theme: 'blue', tone: 'error' });
    } finally {
      setSavingApiKey(false);
    }
  }

  async function saveNexusStates() {
    setSavingNexus(true);
    try {
      for (const stateCode of nexusStates) {
        const status = nexusStatuses[stateCode] || 'yes';
        const { data: existing } = await supabase
          .from('dealer_nexus_states')
          .select('id')
          .eq('state', stateCode)
          .eq('is_current', true)
          .maybeSingle();

        if (existing) {
          const { error } = await supabase
            .from('dealer_nexus_states')
            .update({ nexus_status: status, updated_at: new Date().toISOString() })
            .eq('id', existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('dealer_nexus_states')
            .insert({
              state: stateCode,
              nexus_status: status,
              source: 'manual_entry',
              is_current: true,
              effective_from: new Date().toISOString().split('T')[0],
            });
          if (error) throw error;
        }
      }

      for (const stateCode of Object.keys(nexusStatuses)) {
        if (!nexusStates.includes(stateCode)) {
          const { data: existing } = await supabase
            .from('dealer_nexus_states')
            .select('id')
            .eq('state', stateCode)
            .eq('is_current', true)
            .maybeSingle();

          if (existing) {
            const { error } = await supabase
              .from('dealer_nexus_states')
              .update({ is_current: false, effective_through: new Date().toISOString().split('T')[0], updated_at: new Date().toISOString() })
              .eq('id', existing.id);
            if (error) throw error;
          }
        }
      }

      setShowNexusSettings(false);
      notify('Nexus states saved. The tax engine will now use these states for collection status.', { theme: 'blue', tone: 'success' });
    } catch (error) {
      console.error('Error saving nexus states:', error);
      notify('Failed to save nexus states', { theme: 'blue', tone: 'error' });
    } finally {
      setSavingNexus(false);
    }
  }

  async function testApiKey() {
    if (!hasTaxjarApiKey || taxjarApiKey || savingApiKey || testingApiKey) return;
    setTestingApiKey(true);
    try {
      await testTaxJarConnection();
      notify('TaxJar calculation service verified!', { theme: 'blue', tone: 'success' });
    } catch (error: unknown) {
      notify(`TaxJar connection failed: ${error instanceof Error ? error.message : 'Unknown error'}`, { theme: 'blue', tone: 'error' });
    } finally {
      setTestingApiKey(false);
    }
  }

  async function handleLookupZip() {
    if (!lookupZip.trim()) return;

    setLookingUp(true);
    try {
      const result = await lookupTaxRateByZip(lookupZip);
      if (result) {
        setEditingJurisdiction(result);
        setShowAddModal(true);
      } else {
        notify('Could not find tax rate for this zip code. Please enter manually.', { theme: 'blue', tone: 'error' });
      }
    } catch (error: any) {
      console.error('Error looking up tax rate:', error);
      const errorMessage = error?.message || 'Failed to lookup tax rate. Please try again or enter manually.';
      notify(errorMessage, { theme: 'blue', tone: 'error' });
    } finally {
      setLookingUp(false);
    }
  }

  function handleAddNew() {
    setEditingJurisdiction({
      id: '',
      zip_code: '',
      city: '',
      county: '',
      state: 'KS',
      combined_rate: 0,
      state_rate: 0,
      county_rate: 0,
      city_rate: 0,
      special_rate: 0,
      jurisdiction_name: '',
      is_default: false,
      ks_jurisdiction_code: '',
    });
    setShowAddModal(true);
  }

  function toggleNexusState(code: string) {
    setNexusStates(prev =>
      prev.includes(code) ? prev.filter(s => s !== code) : [...prev, code]
    );
    setNexusStatuses(prev => {
      if (prev[code]) {
        const next = { ...prev };
        delete next[code];
        return next;
      }
      return { ...prev, [code]: 'yes' };
    });
  }

  const uniqueStates = [...new Set(jurisdictions.map(j => j.state))].sort();

  const filteredJurisdictions = jurisdictions.filter((j) => {
    const matchSearch = searchTerm === ''
      ? true
      : j.jurisdiction_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        j.zip_code?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        j.state.toLowerCase().includes(searchTerm.toLowerCase());
    const matchState = stateFilter === '' || j.state === stateFilter;
    return matchSearch && matchState;
  });

  const activeRules = activeRulesState ? STATE_TAX_RULES[activeRulesState] : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-start">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Tax Rate Management</h2>
          <p className="mt-1 text-sm text-gray-600">
            Configure sales tax jurisdictions and rates for all service areas
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setShowNexusSettings(!showNexusSettings)}
            className="border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 flex items-center gap-2"
          >
            <Globe className="w-4 h-4" />
            Nexus States
            {nexusStates.length > 0 && (
              <span className="bg-blue-100 text-blue-700 text-xs font-medium px-1.5 py-0.5 rounded-full">
                {nexusStates.length}
              </span>
            )}
          </button>
          <button
            onClick={handleAddNew}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add Tax Rate
          </button>
        </div>
      </div>

      {/* Nexus States Settings */}
      {showNexusSettings && (
        <div className="bg-white rounded-lg shadow border border-gray-200 p-6">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                <Globe className="w-5 h-5 text-blue-600" />
                Nexus State Configuration
              </h3>
              <p className="text-sm text-gray-600 mt-1">
                Select all states where your company has sales tax nexus and set the collection status. The tax engine uses these settings to determine whether to collect sales tax.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 mb-5">
            {allStates.map(({ state_code: code, state_name: name, library_status }) => {
              const isActive = nexusStates.includes(code);

              const isVerified = library_status === 'verified';
              return (
                <label
                  key={code}
                  className={`flex flex-col gap-1 p-3 rounded-lg border-2 cursor-pointer transition-all ${
                    isActive
                      ? 'border-blue-500 bg-blue-50'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={() => toggleNexusState(code)}
                        className="rounded border-gray-300 text-blue-600"
                      />
                      <span className="font-semibold text-gray-900">{code}</span>
                    </div>
                    {isVerified && (
                      <span className="text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-medium">Rules</span>
                    )}
                  </div>
                  <span className="text-xs text-gray-600">{name}</span>
                  {isActive && (
                    <select
                      value={nexusStatuses[code] || 'yes'}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setNexusStatuses(prev => ({ ...prev, [code]: e.target.value }))}
                      className="text-xs border border-gray-300 rounded px-1 py-0.5 mt-1"
                    >
                      <option value="yes">Collecting</option>
                      <option value="no">Not Collecting</option>
                      <option value="unknown">Unknown</option>
                    </select>
                  )}
                </label>
              );
            })}
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 flex gap-2">
            <Info className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-amber-800">
              States with an <strong>MJV Default</strong> include prebuilt tax treatment. For other states, configure your company's tax treatment based on guidance from your tax professional.
            </p>
          </div>

          <div className="flex justify-end gap-3">
            <button
              onClick={() => setShowNexusSettings(false)}
              className="px-4 py-2 text-gray-700 hover:text-gray-900"
            >
              Cancel
            </button>
            <button
              onClick={saveNexusStates}
              disabled={savingNexus || nexusStates.length === 0}
              className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              {savingNexus ? 'Saving...' : 'Save Nexus States'}
            </button>
          </div>
        </div>
      )}

      {/* Tax Origin Method */}
      <div className="bg-white rounded-lg shadow border border-gray-200 p-6">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-semibold text-gray-900 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-blue-600" />
              Tax Origin
            </h3>
            <p className="text-sm text-gray-600 mt-1">
              Choose which seller address is used for sales-tax sourcing on all transactions.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label
            className={`flex flex-col gap-1 p-4 rounded-lg border-2 cursor-pointer transition-all ${
              taxOriginMethod === 'corporate'
                ? 'border-blue-500 bg-blue-50'
                : 'border-gray-200 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="taxOriginMethod"
                value="corporate"
                checked={taxOriginMethod === 'corporate'}
                onChange={() => setTaxOriginMethod('corporate')}
                className="text-blue-600"
              />
              <span className="font-semibold text-gray-900">Corporate Address</span>
            </div>
            <p className="text-xs text-gray-500 ml-6">
              Use your main business address (headquarters office) for sales-tax sourcing on all transactions.
            </p>
          </label>

          <label
            className={`flex flex-col gap-1 p-4 rounded-lg border-2 cursor-pointer transition-all ${
              taxOriginMethod === 'assigned_office'
                ? 'border-blue-500 bg-blue-50'
                : 'border-gray-200 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="taxOriginMethod"
                value="assigned_office"
                checked={taxOriginMethod === 'assigned_office'}
                onChange={() => setTaxOriginMethod('assigned_office')}
                className="text-blue-600"
              />
              <span className="font-semibold text-gray-900">Assigned Office Address</span>
            </div>
            <p className="text-xs text-gray-500 ml-6">
              Use the address of the office assigned to each transaction for sales-tax sourcing.
            </p>
          </label>
        </div>

        <div className="flex justify-end mt-4">
          <button
            onClick={async () => {
              setSavingTaxOrigin(true);
              try {
                const { data: settingsData } = await supabase
                  .from('company_settings')
                  .select('id')
                  .maybeSingle();
                if (!settingsData) throw new Error('Company settings not found');
                const { error } = await supabase
                  .from('company_settings')
                  .update({ tax_origin_method: taxOriginMethod })
                  .eq('id', settingsData.id);
                if (error) throw error;
              } catch (error) {
                console.error('Error saving tax origin method:', error);
                notify('Failed to save tax origin setting', { theme: 'blue', tone: 'error' });
              } finally {
                setSavingTaxOrigin(false);
              }
            }}
            disabled={savingTaxOrigin}
            className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            {savingTaxOrigin ? 'Saving...' : 'Save Tax Origin'}
          </button>
        </div>
      </div>

      {/* State Tax Rules Reference */}
      <div className="bg-white rounded-lg shadow border border-gray-200">
        <div className="p-4 border-b border-gray-200">
          <h3 className="font-semibold text-gray-900 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-blue-600" />
            State Tax Rules Reference
          </h3>
          <p className="text-sm text-gray-500 mt-1">Click a state to view its tax rules for parts, labor, and exemptions</p>
        </div>
        <div className="p-4">
          <div className="flex flex-wrap gap-2 mb-4">
            {Object.entries(STATE_TAX_RULES).map(([code, rule]) => (
              <button
                key={code}
                onClick={() => setActiveRulesState(activeRulesState === code ? null : code)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-all ${
                  activeRulesState === code
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-gray-50 text-gray-700 border-gray-200 hover:border-blue-300 hover:text-blue-700'
                }`}
              >
                {code} — {rule.stateName}
              </button>
            ))}
            {Object.keys(STATE_TAX_RULES).length === 0 && (
              <p className="text-sm text-gray-500">No state rules configured yet.</p>
            )}
          </div>

          {activeRules && (
            <div className="bg-gray-50 rounded-lg border border-gray-200 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-gray-900">{activeRules.stateName} — {activeRulesState}</h4>
                <div className="flex items-center gap-3">
                  <div className="flex rounded-lg border border-gray-300 overflow-hidden text-xs font-medium">
                    <button
                      onClick={() => setActiveRulesEnv('residential')}
                      className={`px-3 py-1.5 transition-colors ${activeRulesEnv === 'residential' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                    >
                      Residential
                    </button>
                    <button
                      onClick={() => setActiveRulesEnv('commercial')}
                      className={`px-3 py-1.5 transition-colors border-l border-gray-300 ${activeRulesEnv === 'commercial' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                    >
                      Commercial
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded font-medium">
                      Filing: {activeRules.filingFormNumber}
                    </span>
                    <span className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded font-medium">
                      Exemption: {activeRules.exemptionFormNumber}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  { type: 'original_construction', label: 'Original Construction' },
                  { type: 'remodel', label: 'Remodel / Renovation' },
                  { type: 'general_installation_repair', label: 'General Repair / Service' },
                ].map(({ type, label }) => {
                  const applicability = activeRules.getApplicability(
                    activeRulesEnv,
                    type as 'original_construction' | 'remodel' | 'general_installation_repair'
                  );
                  return (
                    <div key={type} className="bg-white rounded border border-gray-200 p-3">
                      <p className="font-medium text-sm text-gray-900 mb-2">{label}</p>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm">
                          {applicability.partsTaxable ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                          ) : (
                            <CheckCircle className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />
                          )}
                          <span className={applicability.partsTaxable ? 'text-amber-700' : 'text-green-700'}>
                            Parts: {applicability.partsTaxable ? 'Taxable' : 'Exempt'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-sm">
                          {applicability.laborTaxable ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                          ) : (
                            <CheckCircle className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />
                          )}
                          <span className={applicability.laborTaxable ? 'text-amber-700' : 'text-green-700'}>
                            Labor: {applicability.laborTaxable ? 'Taxable' : 'Exempt'}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1">{applicability.explanation}</p>
                      </div>
                    </div>
                  );
                })}
                <div className="bg-white rounded border border-gray-200 p-3 flex flex-col justify-between">
                  <div>
                    <p className="font-medium text-sm text-gray-900 mb-1">Resources</p>
                    <a
                      href={activeRules.revenueAuthorityUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-blue-600 hover:underline flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Revenue Authority Website
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Quick Lookup + API Key */}
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
        <div className="flex items-start justify-between mb-2">
          <div>
            <h3 className="font-semibold text-blue-900 flex items-center gap-2">
              <Search className="w-4 h-4" />
              Quick ZIP Code Lookup
            </h3>
            <p className="text-sm text-blue-700 mt-1">
              Enter a zip code to automatically fetch tax rates via TaxJar and add a jurisdiction
            </p>
          </div>
          <button
            onClick={() => { setTaxjarApiKey(''); setShowApiKeySettings(!showApiKeySettings); }}
            className="text-blue-600 hover:text-blue-800 flex items-center gap-1 text-sm"
          >
            <Key className="w-4 h-4" />
            {hasTaxjarApiKey ? (
              <span className="flex items-center gap-1">
                <CheckCircle className="w-3.5 h-3.5 text-green-600" />
                API Key Configured
              </span>
            ) : 'Configure API Key'}
          </button>
        </div>

        {showApiKeySettings && (
          <div className="mt-3 p-3 bg-white rounded border border-blue-300">
            <div className="flex items-start gap-2 mb-3">
              <ExternalLink className="w-4 h-4 text-blue-600 mt-1 flex-shrink-0" />
              <div className="text-sm text-gray-700">
                <p className="font-medium mb-1">Get a TaxJar API Key</p>
                <p className="mb-2">
                  Sign up at{' '}
                  <a
                    href="https://www.taxjar.com/api/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    taxjar.com
                  </a>{' '}
                  and generate a token from API Access in your account settings.
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <label className="block text-sm font-medium text-gray-700">
                TaxJar API Key
              </label>
              <input
                type="password"
                autoComplete="off"
                disabled={savingApiKey || testingApiKey}
                value={taxjarApiKey}
                onChange={(e) => setTaxjarApiKey(e.target.value)}
                placeholder={hasTaxjarApiKey ? 'Enter a replacement API key...' : 'Enter your TaxJar API key...'}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-500">
                Test Connection uses your saved key. Save any replacement key before testing.
              </p>
              {apiKeyUpdatedAt && (
                <p className="text-xs text-gray-500">
                  Last updated: {new Date(apiKeyUpdatedAt).toLocaleString()}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={saveApiKey}
                  disabled={savingApiKey || testingApiKey || !taxjarApiKey.trim()}
                  className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2 text-sm"
                >
                  <Save className="w-4 h-4" />
                  {savingApiKey ? 'Saving...' : 'Save API Key'}
                </button>
                <button
                  onClick={testApiKey}
                  disabled={testingApiKey || savingApiKey || !hasTaxjarApiKey || !!taxjarApiKey}
                  className="px-4 py-2 border border-blue-300 text-blue-700 rounded-lg hover:bg-blue-50 disabled:opacity-50 text-sm"
                >
                  {testingApiKey ? 'Testing...' : 'Test Connection'}
                </button>
                <button
                  onClick={() => { setTaxjarApiKey(''); setShowApiKeySettings(false); }}
                  className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="flex gap-2 mt-3">
          <input
            type="text"
            value={lookupZip}
            onChange={(e) => setLookupZip(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleLookupZip()}
            placeholder="Enter zip code..."
            className="flex-1 px-3 py-2 border border-blue-300 rounded-lg focus:ring-2 focus:ring-blue-500"
            maxLength={10}
          />
          <button
            onClick={handleLookupZip}
            disabled={lookingUp || !lookupZip.trim()}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {lookingUp ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                Looking up...
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                Lookup
              </>
            )}
          </button>
        </div>
      </div>

      {/* Jurisdictions Table */}
      <div className="bg-white rounded-lg shadow">
        <div className="p-4 border-b border-gray-200">
          <div className="flex gap-3">
            <div className="relative flex-1">
              <Search className="w-5 h-5 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search jurisdictions..."
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
            </div>
            {uniqueStates.length > 1 && (
              <select
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 text-sm"
              >
                <option value="">All States</option>
                {uniqueStates.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Jurisdiction
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Zip / State
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Filing Code
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Tax Rates
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Status
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {filteredJurisdictions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-gray-500">
                    No tax jurisdictions found. Add one or use the ZIP lookup above.
                  </td>
                </tr>
              ) : (
                filteredJurisdictions.map((jurisdiction) => {
                  const stateCode = jurisdiction.state?.toUpperCase();
                  const hasKsCode = stateCode === 'KS' && jurisdiction.ks_jurisdiction_code;
                  const hasMoCode = stateCode === 'MO' && jurisdiction.mo_jurisdiction_code;
                  const missingCode = (stateCode === 'KS' && !jurisdiction.ks_jurisdiction_code) ||
                                      (stateCode === 'MO' && !jurisdiction.mo_jurisdiction_code);

                  return (
                    <tr key={jurisdiction.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          {jurisdiction.is_default && (
                            <Star className="w-4 h-4 text-yellow-500 fill-current flex-shrink-0" />
                          )}
                          <div>
                            <div className="font-medium text-gray-900">
                              {jurisdiction.jurisdiction_name}
                            </div>
                            {(jurisdiction.city || jurisdiction.county) && (
                              <div className="text-sm text-gray-500 flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {[jurisdiction.city, jurisdiction.county ? `${jurisdiction.county} County` : ''].filter(Boolean).join(', ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm text-gray-900">
                        <div>{jurisdiction.zip_code || '-'}</div>
                        <div className="mt-0.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold ${
                            stateCode === 'KS' ? 'bg-blue-100 text-blue-800' :
                            stateCode === 'MO' ? 'bg-red-100 text-red-800' :
                            'bg-gray-100 text-gray-700'
                          }`}>
                            {stateCode}
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm">
                        {hasKsCode && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                            <Hash className="w-3 h-3" />
                            KS: {jurisdiction.ks_jurisdiction_code}
                          </span>
                        )}
                        {hasMoCode && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                            <Hash className="w-3 h-3" />
                            MO: {jurisdiction.mo_jurisdiction_code}
                          </span>
                        )}
                        {missingCode && (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                            <AlertTriangle className="w-3 h-3" />
                            Missing
                          </span>
                        )}
                        {!['KS', 'MO'].includes(stateCode) && (
                          <span className="text-gray-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <div className="text-sm font-semibold text-gray-900">
                          {formatTaxRate(jurisdiction.combined_rate)} combined
                        </div>
                        <div className="text-xs text-gray-500">
                          State: {formatTaxRate(jurisdiction.state_rate)} | County: {formatTaxRate(jurisdiction.county_rate)}
                          {jurisdiction.city_rate > 0 && ` | City: ${formatTaxRate(jurisdiction.city_rate)}`}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col gap-1">
                          {jurisdiction.is_default && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800 w-fit">
                              Default
                            </span>
                          )}
                          {(jurisdiction as any).source === 'taxjar' && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 w-fit">
                              TaxJar
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right space-x-2">
                        <button
                          onClick={() => {
                            setEditingJurisdiction(jurisdiction);
                            setShowAddModal(true);
                          }}
                          className="text-blue-600 hover:text-blue-800"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            if (jurisdiction.is_default) {
                              notify('Cannot delete the default tax jurisdiction.', { theme: 'blue', tone: 'warning' });
                              return;
                            }
                            setConfirmDeleteId(jurisdiction.id);
                          }}
                          className="text-red-600 hover:text-red-800"
                          disabled={jurisdiction.is_default}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showAddModal && editingJurisdiction && (
        <JurisdictionModal
          jurisdiction={editingJurisdiction}
          allStates={allStates}
          onClose={() => {
            setShowAddModal(false);
            setEditingJurisdiction(null);
          }}
          onSave={() => {
            setShowAddModal(false);
            setEditingJurisdiction(null);
            loadJurisdictions();
          }}
        />
      )}

      <ConfirmModal
        isOpen={confirmDeleteId !== null}
        title="Delete Tax Jurisdiction"
        message="Are you sure you want to delete this tax jurisdiction? This action cannot be undone."
        variant="danger"
        confirmLabel="Delete"
        onConfirm={() => {
          if (confirmDeleteId) deleteJurisdiction(confirmDeleteId);
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
}

function JurisdictionModal({
  jurisdiction,
  allStates,
  onClose,
  onSave,
}: {
  jurisdiction: TaxJurisdiction;
  allStates: StateLibraryEntry[];
  onClose: () => void;
  onSave: () => void;
}) {
  const [formData, setFormData] = useState<TaxJurisdiction & { mo_jurisdiction_code?: string }>(
    jurisdiction as TaxJurisdiction & { mo_jurisdiction_code?: string }
  );
  const [saving, setSaving] = useState(false);

  const stateCode = formData.state?.toUpperCase();
  const stateRules = STATE_TAX_RULES[stateCode];

  function autoCalcCombined() {
    const total = (formData.state_rate || 0) + (formData.county_rate || 0) + (formData.city_rate || 0) + (formData.special_rate || 0);
    setFormData(prev => ({ ...prev, combined_rate: total }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const { data: profileData } = await supabase
        .from('profiles')
        .select('organization_id')
        .eq('id', user.id)
        .maybeSingle();

      const dataToSave = {
        ...formData,
        state: formData.state?.toUpperCase(),
        organization_id: profileData?.organization_id,
        updated_at: new Date().toISOString(),
      };

      if (formData.id) {
        const { error } = await supabase
          .from('tax_jurisdictions')
          .update(dataToSave)
          .eq('id', formData.id);

        if (error) throw error;
      } else {
        const { error } = await supabase.from('tax_jurisdictions').insert([dataToSave]);
        if (error) throw error;
      }

      onSave();
    } catch (error) {
      console.error('Error saving jurisdiction:', error);
      notify('Failed to save tax jurisdiction.', { theme: 'blue', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <form onSubmit={handleSubmit}>
          <div className="p-6 border-b border-gray-200">
            <h3 className="text-lg font-semibold">
              {formData.id ? 'Edit Tax Jurisdiction' : 'Add Tax Jurisdiction'}
            </h3>
          </div>

          <div className="p-6 space-y-5">
            {/* State Rules Notice */}
            {stateRules && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex gap-2">
                <Info className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-blue-800">
                  <strong>{stateRules.stateName}</strong> — Built-in tax rules active.
                  Filing form: <strong>{stateRules.filingFormNumber}</strong>.
                  Labor exemptions and parts taxability are automatically calculated based on project type.
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Jurisdiction Name *
                </label>
                <input
                  type="text"
                  required
                  value={formData.jurisdiction_name}
                  onChange={(e) => setFormData({ ...formData, jurisdiction_name: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="e.g., Overland Park, Johnson County, KS"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Zip Code</label>
                <input
                  type="text"
                  value={formData.zip_code || ''}
                  onChange={(e) => setFormData({ ...formData, zip_code: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="66210"
                  maxLength={10}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">State *</label>
                <select
                  required
                  value={formData.state}
                  onChange={(e) => setFormData({ ...formData, state: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Select state...</option>
                  {allStates.map(s => (
                    <option key={s.state_code} value={s.state_code}>{s.state_code} — {s.state_name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">City</label>
                <input
                  type="text"
                  value={formData.city || ''}
                  onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">County</label>
                <input
                  type="text"
                  value={formData.county || ''}
                  onChange={(e) => setFormData({ ...formData, county: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* KS Filing Code */}
              {stateCode === 'KS' && (
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    <span className="flex items-center gap-1">
                      <Hash className="w-3.5 h-3.5" />
                      KS ST-36 Jurisdiction Code
                    </span>
                  </label>
                  <input
                    type="text"
                    value={formData.ks_jurisdiction_code || ''}
                    onChange={(e) => setFormData({ ...formData, ks_jurisdiction_code: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 028"
                    maxLength={10}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Required for Kansas ST-36 filing worksheet. Find codes at{' '}
                    <a href="https://www.ksrevenue.gov/salesinfo.html" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      ksrevenue.gov
                    </a>.
                  </p>
                </div>
              )}

              {/* MO Filing Code */}
              {stateCode === 'MO' && (
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    <span className="flex items-center gap-1">
                      <Hash className="w-3.5 h-3.5" />
                      MO Form 53-1 District Code
                    </span>
                  </label>
                  <input
                    type="text"
                    value={formData.mo_jurisdiction_code || ''}
                    onChange={(e) => setFormData({ ...formData, mo_jurisdiction_code: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 11-000"
                    maxLength={20}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Required for Missouri Form 53-1 filing. Find codes at{' '}
                    <a href="https://dor.mo.gov/business/sales/" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      dor.mo.gov
                    </a>.
                  </p>
                </div>
              )}
            </div>

            {/* Tax Rates */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center justify-between mb-3">
                <h4 className="font-medium text-gray-900">Tax Rates</h4>
                <button
                  type="button"
                  onClick={autoCalcCombined}
                  className="text-xs text-blue-600 hover:text-blue-800 underline"
                >
                  Auto-calculate combined
                </button>
              </div>
              <div className="grid grid-cols-2 gap-4">
                {[
                  { key: 'state_rate', label: 'State Rate (%)', placeholder: stateCode === 'KS' ? '6.5' : stateCode === 'MO' ? '4.225' : '6.25' },
                  { key: 'county_rate', label: 'County Rate (%)', placeholder: '1.00' },
                  { key: 'city_rate', label: 'City Rate (%)', placeholder: '1.00' },
                  { key: 'special_rate', label: 'Special District Rate (%)', placeholder: '0.50' },
                ].map(({ key, label, placeholder }) => (
                  <div key={key}>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      max="100"
                      value={(formData[key as keyof typeof formData] as number) * 100}
                      onChange={(e) =>
                        setFormData({ ...formData, [key]: (parseFloat(e.target.value) || 0) / 100 })
                      }
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      placeholder={placeholder}
                    />
                  </div>
                ))}

                <div className="col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Combined Rate (%) *
                  </label>
                  <input
                    type="number"
                    required
                    step="0.001"
                    min="0"
                    max="100"
                    value={formData.combined_rate * 100}
                    onChange={(e) =>
                      setFormData({ ...formData, combined_rate: (parseFloat(e.target.value) || 0) / 100 })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 font-semibold"
                    placeholder="8.475"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Enter as percentage (e.g., 8.475 for 8.475%). Use the "Auto-calculate" link above to sum the components.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="is_default"
                checked={formData.is_default}
                onChange={(e) => setFormData({ ...formData, is_default: e.target.checked })}
                className="rounded border-gray-300"
              />
              <label htmlFor="is_default" className="text-sm text-gray-700">
                Set as default company tax rate
              </label>
            </div>
          </div>

          <div className="p-6 border-t border-gray-200 flex justify-end gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 text-gray-700 hover:text-gray-900">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Jurisdiction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { TellUsGlobalControl } from './TellUsGlobalControl';
import { CableTrackerSettings } from './CableTrackerSettings';
import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Search, Settings as SettingsIcon } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

const WorkOrderSettings = lazy(() => import('./WorkOrderSettings').then(m => ({ default: m.WorkOrderSettings })));
const UserManagement = lazy(() => import('./UserManagement').then(m => ({ default: m.UserManagement })));
const UserSessionsViewerEnhanced = lazy(() => import('./UserSessionsViewerEnhanced').then(m => ({ default: m.UserSessionsViewerEnhanced })));
const CustomerPortalSettings = lazy(() => import('./CustomerPortalSettings').then(m => ({ default: m.CustomerPortalSettings })));
const CompanySettings = lazy(() => import('./CompanySettings').then(m => ({ default: m.CompanySettings })));
const BusinessCardManager = lazy(() => import('../BusinessCard/BusinessCardManager').then(m => ({ default: m.BusinessCardManager })));
const IntegrationsSettings = lazy(() => import('./IntegrationsSettings').then(m => ({ default: m.IntegrationsSettings })));
const SuggestionManagement = lazy(() => import('./SuggestionManagement').then(m => ({ default: m.SuggestionManagement })));
const ProductsManagement = lazy(() => import('../Products/ProductsManagement'));
const PointsAndRewards = lazy(() => import('./PointsAndRewards').then(m => ({ default: m.PointsAndRewards })));
const PriorityManagement = lazy(() => import('./PriorityManagement').then(m => ({ default: m.PriorityManagement })));
const EmailTemplates = lazy(() => import('./EmailTemplates').then(m => ({ default: m.EmailTemplates })));
const CompanyMessagesManagement = lazy(() => import('./CompanyMessagesManagement').then(m => ({ default: m.CompanyMessagesManagement })));
const PermissionsManagement = lazy(() => import('./PermissionsManagement').then(m => ({ default: m.PermissionsManagement })));
const RolePermissionManagement = lazy(() => import('./RolePermissionManagement').then(m => ({ default: m.RolePermissionManagement })));
const DepartmentManager = lazy(() => import('./DepartmentManager').then(m => ({ default: m.DepartmentManager })));
const SalesTaxManagement = lazy(() => import('./SalesTaxManagement'));
const TravelBonusSettings = lazy(() => import('./TravelBonusSettings').then(m => ({ default: m.TravelBonusSettings })));
const ContractManagement = lazy(() => import('./ContractManagement'));
const TimeClockManagement = lazy(() => import('./TimeClockManagement').then(m => ({ default: m.TimeClockManagement })));
const ProposalTemplateSettings = lazy(() => import('./ProposalTemplateSettings').then(m => ({ default: m.ProposalTemplateSettings })));
const LaborPhaseManagement = lazy(() => import('./LaborPhaseManagement').then(m => ({ default: m.LaborPhaseManagement })));
const ClassManager = lazy(() => import('../Proposals/ClassManager'));
const OrphanedRecordsManager = lazy(() => import('./OrphanedRecordsManager'));
const CatalogManagement = lazy(() => import('./CatalogManagement'));
const SalesTargetManagement = lazy(() => import('./SalesTargetManagement').then(m => ({ default: m.SalesTargetManagement })));
const TvChannelSettings = lazy(() => import('./TvChannelSettings'));
const KioskSettings = lazy(() => import('./KioskSettings').then(m => ({ default: m.KioskSettings })));
const ContactCSVImport = lazy(() => import('./ContactCSVImport').then(m => ({ default: m.ContactCSVImport })));

function SettingsLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-12">
      <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-blue-500 border-t-transparent"></div>
    </div>
  );
}

export function Settings({ initialTab, onNavigate }: { initialTab?: string; onNavigate?: (tab: string) => void } = {}) {
  const { companySettings, profile } = useAuth();
  const jobModuleEnabled = companySettings?.job_module_enabled ?? false;
  const isAdminOrManager = profile?.role === 'admin' || profile?.role === 'manager';
  type SettingsTab = 'tv_channels' | 'cable_tracker' | 'messages' | 'users' | 'sessions' | 'permissions' | 'roles' | 'cards' | 'company' | 'departments' | 'integrations' | 'salestax' | 'salestargets' | 'suggestions' | 'products' | 'catalog' | 'rewards' | 'priorities' | 'emails' | 'travel' | 'contracts' | 'timeclock' | 'proposals' | 'labor' | 'classes' | 'orphaned' | 'kiosk' | 'contact_import' | 'work_orders' | 'portal' | 'billing' | 'automation' | 'email_config';
  const validTabs: SettingsTab[] = ['tv_channels', 'cable_tracker', 'messages', 'users', 'sessions', 'permissions', 'roles', 'cards', 'company', 'departments', 'integrations', 'salestax', 'salestargets', 'suggestions', 'products', 'catalog', 'rewards', 'priorities', 'emails', 'travel', 'contracts', 'timeclock', 'proposals', 'labor', 'classes', 'orphaned', 'kiosk', 'contact_import', 'work_orders', 'portal', 'billing', 'automation', 'email_config'];
  const adminGroups = [
    { id: 'company', label: 'Company & Branding' },
    { id: 'people', label: 'People & Access' },
    { id: 'sales', label: 'Sales & Finance' },
    { id: 'operations', label: 'Operations' },
    { id: 'communications', label: 'Communications' },
    { id: 'system', label: 'System & Tools' },
  ] as const;
  const adminItems: { id: SettingsTab; label: string; group: typeof adminGroups[number]['id']; visible?: boolean }[] = [
    { id: 'company', label: 'Company Settings', group: 'company' },
    { id: 'cards', label: 'Business Cards', group: 'company' },
    { id: 'tv_channels', label: 'TV Channels', group: 'company' },
    { id: 'portal', label: 'Customer Portal', group: 'company' },
    { id: 'billing', label: 'Billing & Payments', group: 'sales' },
    { id: 'automation', label: 'Automation', group: 'operations' },
    { id: 'users', label: 'Users', group: 'people' },
    { id: 'sessions', label: 'Sessions', group: 'people' },
    { id: 'roles', label: 'Roles', group: 'people' },
    { id: 'permissions', label: 'Permissions', group: 'people' },
    { id: 'departments', label: 'Departments', group: 'people' },
    { id: 'rewards', label: 'Points & Rewards', group: 'operations' },
    { id: 'kiosk', label: 'Kiosk', group: 'sales', visible: isAdminOrManager },
    { id: 'proposals', label: 'Proposal Templates', group: 'sales' },
    { id: 'salestax', label: 'Sales Tax', group: 'sales' },
    { id: 'salestargets', label: 'Sales Targets', group: 'sales' },
    { id: 'contracts', label: 'Contracts', group: 'sales' },
    { id: 'work_orders', label: 'Work Orders', group: 'operations', visible: profile?.role === 'admin' },
    { id: 'labor', label: 'Labor Phases', group: 'operations' },
    { id: 'timeclock', label: 'Time Clock', group: 'operations' },
    { id: 'travel', label: 'Travel Bonus', group: 'operations' },
    { id: 'priorities', label: 'Priorities', group: 'operations' },
    { id: 'emails', label: 'Email Templates', group: 'communications' },
    { id: 'email_config', label: 'Email Settings', group: 'communications' },
    { id: 'messages', label: 'Company Messages', group: 'communications' },
    { id: 'integrations', label: 'Integrations', group: 'system' },
    { id: 'products', label: 'Products', group: 'system', visible: jobModuleEnabled },
    { id: 'catalog', label: 'Catalog Setup', group: 'system' },
    { id: 'cable_tracker', label: 'Cable Tracker', group: 'system', visible: profile?.role === 'admin' },
    { id: 'contact_import', label: 'Contact Import', group: 'sales', visible: profile?.role === 'admin' },
    { id: 'orphaned', label: 'System Maintenance', group: 'system' },
  ];
  const getTabFromUrl = (): SettingsTab => {
    const tab = new URLSearchParams(window.location.search).get('settingsTab') as SettingsTab | null;
    if (new URLSearchParams(window.location.search).get('settingsTab') === 'text_messaging') return 'integrations';
    if (tab && validTabs.includes(tab)) return tab;
    // A direct integration link must open the parent Integrations settings page.
    const integration = new URLSearchParams(window.location.search).get('integration');
    if (integration || new URLSearchParams(window.location.search).has('qbo')) return 'integrations';
    return ((initialTab as SettingsTab) || 'users');
  };
  const [activeTab, setActiveTabState] = useState<SettingsTab>(getTabFromUrl);
  const groupForTab = (tab: SettingsTab) => adminItems.find(item => item.id === tab)?.group || 'people';
  const [selectedGroup, setSelectedGroup] = useState<typeof adminGroups[number]['id']>(() => groupForTab(getTabFromUrl()));
  const [settingsSearch, setSettingsSearch] = useState('');
  const visibleSettings = adminItems.filter(item => item.visible !== false && (settingsSearch.trim()
    ? `${item.label} ${adminGroups.find(group => group.id === item.group)?.label || ''}`.toLowerCase().includes(settingsSearch.trim().toLowerCase())
    : item.group === selectedGroup));
  const setActiveTab = useCallback((tab: SettingsTab, managedUser?: string) => {
    setActiveTabState(tab);
    setSelectedGroup(groupForTab(tab));
    const url = new URL(window.location.href);
    if (tab === 'users') url.searchParams.delete('settingsTab');
    else url.searchParams.set('settingsTab', tab);
    if (managedUser) {
      url.searchParams.set('managedUser', managedUser);
      url.searchParams.set('userSection', 'access');
    } else if (tab !== 'users') {
      url.searchParams.delete('managedUser');
      url.searchParams.delete('userSection');
    }
    window.history.pushState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const handlePopState = () => { const tab = getTabFromUrl(); setActiveTabState(tab); setSelectedGroup(groupForTab(tab)); };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [initialTab]);

  return (
    <div className="min-w-0 space-y-3">
      <div className="rounded-xl border border-subtle bg-canvas">
        <div className="border-b border-subtle px-3 py-2 sm:px-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="flex shrink-0 items-center gap-2 text-base font-semibold text-primary">
              <SettingsIcon className="size-4 text-muted" aria-hidden />
              Dealer Admin
            </h2>
            <select aria-label="Admin category" value={selectedGroup}
              onChange={event => {
                const firstPage = adminItems.find(item => item.group === event.target.value && item.visible !== false);
                if (firstPage) { setSettingsSearch(''); setActiveTab(firstPage.id); }
              }}
              className="min-h-10 min-w-0 rounded-lg border border-subtle bg-surface px-2 text-sm text-primary">
              {adminGroups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
            </select>
            <label className="flex min-h-10 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-lg border border-subtle bg-surface px-3 sm:ml-auto sm:max-w-xs">
              <Search className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="sr-only">Search admin settings</span>
              <input type="search" value={settingsSearch} onChange={e => setSettingsSearch(e.target.value)}
                placeholder="Search admin settings…" className="w-full min-w-0 bg-transparent text-sm text-primary" />
            </label>
            <TellUsGlobalControl />
          </div>
          <nav aria-label="Admin settings" className="mt-1 flex gap-1 overflow-x-auto">
            {visibleSettings.map(item => (
              <button key={item.id} type="button" onClick={() => { setSettingsSearch(''); setActiveTab(item.id); }}
                aria-current={activeTab === item.id ? 'page' : undefined}
                className={`shrink-0 rounded-md px-3 py-2 text-sm transition-colors ${activeTab === item.id ? 'bg-blue-500/10 font-semibold text-brand' : 'text-secondary hover:bg-surface hover:text-primary'}`}>
                {item.label}
              </button>
            ))}
            {visibleSettings.length === 0 && <p className="py-2 text-sm text-muted">No settings match your search.</p>}
          </nav>
        </div>

        <div className="min-w-0 p-2 sm:p-3">
          <Suspense fallback={<SettingsLoadingFallback />}>
            {activeTab === 'tv_channels' && <TvChannelSettings />}
            {activeTab === 'work_orders' && <WorkOrderSettings />}
            {activeTab === 'users' && <UserManagement onNavigate={onNavigate} />}
            {activeTab === 'sessions' && <UserSessionsViewerEnhanced />}
            {activeTab === 'roles' && <RolePermissionManagement />}
            {activeTab === 'permissions' && <PermissionsManagement onManageAccess={id => setActiveTab('users', id)} />}
            {activeTab === 'cards' && <BusinessCardManager />}
            {activeTab === 'company' && <CompanySettings />}
            {activeTab === 'billing' && <CompanySettings section="billing" />}
            {activeTab === 'automation' && <CompanySettings section="automation" />}
            {activeTab === 'email_config' && <CompanySettings section="email" />}
            {activeTab === 'portal' && <CustomerPortalSettings />}
            {activeTab === 'departments' && <DepartmentManager />}
            {activeTab === 'integrations' && <IntegrationsSettings />}
            {activeTab === 'salestax' && <SalesTaxManagement />}
            {activeTab === 'salestargets' && <SalesTargetManagement />}
            {activeTab === 'suggestions' && <SuggestionManagement />}
            {activeTab === 'contracts' && <ContractManagement />}
            {activeTab === 'products' && jobModuleEnabled && <ProductsManagement />}
            {activeTab === 'catalog' && <CatalogManagement />}
            {activeTab === 'cable_tracker' && profile?.role === 'admin' && <CableTrackerSettings />}
            {activeTab === 'rewards' && <PointsAndRewards />}
            {activeTab === 'priorities' && <PriorityManagement />}
            {activeTab === 'emails' && <EmailTemplates />}
            {activeTab === 'messages' && <CompanyMessagesManagement />}
            {activeTab === 'travel' && <TravelBonusSettings />}
            {activeTab === 'timeclock' && <TimeClockManagement />}
            {activeTab === 'proposals' && <ProposalTemplateSettings />}
            {activeTab === 'labor' && <LaborPhaseManagement />}
            {activeTab === 'classes' && <ClassManager />}
            {activeTab === 'orphaned' && <OrphanedRecordsManager />}
            {activeTab === 'kiosk' && isAdminOrManager && <KioskSettings />}
            {activeTab === 'contact_import' && profile?.role === 'admin' && <ContactCSVImport />}
          </Suspense>
        </div>
      </div>
    </div>
  );
}

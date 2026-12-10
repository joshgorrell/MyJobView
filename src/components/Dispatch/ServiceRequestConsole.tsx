import { useDepartments } from '../../contexts/DepartmentContext';
import { useState, useEffect, Suspense, lazy } from 'react';
import { ListTodo, BarChart3, Inbox, Plus } from 'lucide-react';

const ServiceRequestQueue = lazy(() => import('./ServiceRequestQueue').then(m => ({ default: m.ServiceRequestQueue })));
const ManualIntake = lazy(() => import('./ManualIntake').then(m => ({ default: m.ManualIntake })));
const SmartIntakeHistory = lazy(() => import('./SmartIntakeHistory').then(m => ({ default: m.SmartIntakeHistory })));
const ServiceRequestAnalytics = lazy(() => import('./ServiceRequestAnalytics').then(m => ({ default: m.ServiceRequestAnalytics })));
const SalesServiceRequestsView = lazy(() => import('../Sales/SalesServiceRequestsView').then(m => ({ default: m.SalesServiceRequestsView })));

type TabKey = 'queue' | 'mine' | 'analytics' | 'intake';

const TABS = [
  { key: 'queue' as TabKey, label: 'Queue', icon: ListTodo },
  { key: 'mine' as TabKey, label: 'My Requests', icon: Inbox },
  { key: 'analytics' as TabKey, label: 'Analytics', icon: BarChart3 },
  ...(import.meta.env.VITE_SMART_INTAKE_UI_ENABLED === 'true' || import.meta.env.VITE_SMART_INTAKE_MANUAL_TEST_ENABLED === 'true' ? [{ key: 'intake' as TabKey, label: 'Smart Intake', icon: Inbox }] : []),
];

function TabFallback() {
  return (
    <div className="flex items-center justify-center min-h-[300px]">
      <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-blue-500 border-t-transparent" />
    </div>
  );
}

interface ServiceRequestConsoleProps {
  initialTab?: TabKey;
}

export function ServiceRequestConsole({ initialTab }: ServiceRequestConsoleProps) {
  const { hasModuleAccess } = useDepartments();
  const [requestId, setRequestId] = useState(() => new URLSearchParams(window.location.search).get('serviceRequestId'));
  useEffect(() => {
    const update = () => setRequestId(new URLSearchParams(window.location.search).get('serviceRequestId'));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  const [manualOpen, setManualOpen] = useState(false);
  const manualTestOnly = import.meta.env.VITE_SMART_INTAKE_UI_ENABLED !== 'true';
  const [queueRevision, setQueueRevision] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>(requestId ? 'queue' : initialTab && TABS.some(tab => tab.key === initialTab) ? initialTab : 'queue');
  useEffect(() => { if (requestId) setActiveTab('queue'); }, [requestId]);

  const navigation = (
      <div className="flex flex-nowrap items-center gap-2 min-w-0 max-w-full overflow-x-auto">
      <div className="flex flex-nowrap items-center gap-1 min-w-0 max-w-full overflow-x-auto">
        {TABS.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-1.5 min-h-9 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-muted hover:bg-elevated hover:text-primary'
              }`}
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              {tab.label}
            </button>
          );
        })}
      </div>
      {hasModuleAccess('punchlist') && <a href="/test-and-tune" className="inline-flex min-h-9 shrink-0 items-center px-2 text-xs sm:text-sm text-info hover:underline">Test &amp; Tune →</a>}
      </div>
  );
  return (
    <div className="w-full max-w-full min-w-0 space-y-2">


      {activeTab !== 'queue' && navigation}
      {activeTab === 'intake' && <button type="button" onClick={() => setManualOpen(value => !value)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500"><Plus className="h-4 w-4" /> New Intake</button>}
      <Suspense fallback={<TabFallback />}>
        {activeTab === 'intake' && manualOpen && <ManualIntake serviceOnly={manualTestOnly} onClose={() => setManualOpen(false)} onCreated={() => { setManualOpen(false); setQueueRevision(value => value + 1); setActiveTab('queue'); }} />}
        {activeTab === 'queue' && <ServiceRequestQueue key={`${queueRevision}:${requestId || 'queue'}`} requestId={requestId} navigation={navigation} canViewTestTune={hasModuleAccess('punchlist')} canViewWorkOrders={hasModuleAccess('work_orders')} />}
        {activeTab === 'analytics' && <ServiceRequestAnalytics />}
        {activeTab === 'mine' && <SalesServiceRequestsView ownOnly />}
        {activeTab === 'intake' && !manualTestOnly && <SmartIntakeHistory />}
        {activeTab === 'intake' && manualTestOnly && <p className="text-sm text-gray-400">Manual Service Request testing is enabled. Automated email and SMS intake are not active.</p>}
      </Suspense>
    </div>
  );
}


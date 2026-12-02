import { useEffect, useState } from 'react';
import { ClipboardList, Users, ArrowUpRight } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useDepartments } from '../../contexts/DepartmentContext';
import { markPunchlistSeen } from '../../hooks/usePunchlistUnseenCount';
import { TestTuneProjectAdjustments } from './TestTuneProjectAdjustments';
import { PunchlistInviteManager } from './PunchlistInviteManager';

type WorkspaceView = 'feed' | 'access';

export function PunchlistAdminDashboard({ onOpenSalesOrder }: { onOpenSalesOrder?: (id: string) => void }) {
  const { profile } = useAuth();
  const { hasModuleAccess } = useDepartments();
  const [view, setView] = useState<WorkspaceView>('feed');

  useEffect(() => { if (profile?.id) void markPunchlistSeen(profile.id); }, [profile?.id]);

  const tabs: Array<{ id: WorkspaceView; label: string; icon: typeof ClipboardList }> = [
    { id: 'feed', label: 'Tasks', icon: ClipboardList },
    { id: 'access', label: 'Customers', icon: Users },
  ];

  return (
    <section className="min-w-0 w-full max-w-full space-y-2 sm:space-y-3 pb-4">
      <header className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="hidden sm:block text-xs font-semibold uppercase tracking-wider text-secondary">Production · Customer Care</p>
          <h1 className="text-xl font-bold tracking-tight text-primary sm:text-2xl">Test &amp; Tune</h1>
          <p className="hidden sm:block max-w-2xl text-xs text-secondary">
            Track post-installation punch-list items, coordinate follow-up work, and manage customer access.
          </p>
        </div>
        {hasModuleAccess('service_requests') && (
          <a
            href="/service-requests"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 text-xs font-semibold text-info hover:bg-surface-hover sm:gap-2 sm:border sm:border-subtle sm:bg-surface sm:px-4 sm:py-2 sm:text-sm sm:text-primary"
          >
            Service Requests <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        )}
      </header>

      <nav aria-label="Test and Tune views" className="flex min-w-0 gap-1 border-b border-subtle">
        {tabs.map(({ id, label, icon: Icon }) => {
          const active = view === id;
          return (
            <button key={id} type="button" onClick={() => setView(id)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex min-h-11 flex-1 sm:flex-none justify-center items-center gap-2 whitespace-nowrap border-b-2 px-2 sm:px-3 py-1 sm:py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${active ? 'border-blue-500 text-primary' : 'border-transparent text-secondary hover:text-primary'}`}>
              <Icon className="h-4 w-4" aria-hidden="true" />{label}
            </button>
          );
        })}
      </nav>

      <div className="min-w-0 max-w-full">
        {view === 'feed'
          ? <TestTuneProjectAdjustments canViewServiceRequests={hasModuleAccess('service_requests')} />
          : <PunchlistInviteManager onOpenSalesOrder={onOpenSalesOrder} onViewCustomerTasks={(contactId, _name, status) => {
              const params = new URLSearchParams({ contactId, history: '1', tuneStatus: status });
              window.location.assign(`/test-and-tune?${params}`);
            }} />}
      </div>
    </section>
  );
}

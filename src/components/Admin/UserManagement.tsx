import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { Profile } from '../../lib/types';
import { formatRoleName } from '../../lib/utils';
import { AddUserForm, type CreatedUserData } from './AddUserForm';
import { InviteUserForm } from './InviteUserForm';
import { EditUserForm, type UserSection } from './EditUserForm';
import { UserCreatedConfirmation } from './UserCreatedConfirmation';
import { useToast } from '../Shared/Toast';
import './UserManagement.css';

interface AccountEmailStatus {
  user_id: string;
  welcome_sent_at: string | null;
  welcome_error: string | null;
  reset_sent_at: string | null;
  reset_error: string | null;
  activated_at: string | null;
}

interface DirectoryMetadata {
  accounts: Map<string, AccountEmailStatus> | null;
  payroll: Map<string, boolean> | null;
  offices: Map<string, string> | null;
  memberships: Map<string, string[]> | null;
  roles: Map<string, string>;
}

const setupActions = {
  classification: { title: 'Review classification', section: 'pay' },
  payroll: { title: 'Review payroll setup', section: 'pay' },
  welcome: { title: 'Send or retry welcome email', section: 'review' },
  activation: { title: 'Review pending activation', section: 'review' },
} satisfies Record<string, { title: string; section: UserSection }>;

type SetupAction = keyof typeof setupActions;

const control = 'mjv-user-control rounded-lg border border-subtle bg-canvas px-3 py-2 text-sm text-primary';
const primary = 'mjv-user-control inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700';
const initialFilters = { search: '', role: '', office: '', signIn: '', setup: '' };

function readRecord() {
  const query = new URLSearchParams(window.location.search);
  const id = query.get('managedUser');
  const section = query.get('userSection');
  const sections: UserSection[] = ['review', 'profile', 'access', 'pay', 'notifications'];
  return id ? { id, section: sections.find(value => value === section) || 'review' as const } : null;
}

export function UserManagement({ onNavigate }: { onNavigate?: (tab: string) => void }) {
  const toast = useToast();
  const [filters, setFilters] = useState(initialFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [sendingAccountEmail, setSendingAccountEmail] = useState<string | null>(null);
  const [users, setUsers] = useState<Profile[]>([]);
  const [metadata, setMetadata] = useState<DirectoryMetadata>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [record, setRecord] = useState(readRecord);
  const [directUser, setDirectUser] = useState<{ id: string; profile: Profile | null; error: boolean }>();
  const [recordRetry, setRecordRetry] = useState(0);
  const [fullSetup, setFullSetup] = useState(false);
  const [createdUserData, setCreatedUserData] = useState<CreatedUserData | null>(null);
  const [pendingUserSetup, setPendingUserSetup] = useState<CreatedUserData['pending']>();
  const request = useRef(0);
  const directoryRef = useRef<HTMLDivElement>(null);
  const scrollTarget = useRef<HTMLElement | Window>(window);
  const savedScroll = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const focusFrame = useRef(0);

  useEffect(() => {
    void loadUsers();
    const onPopState = () => setRecord(readRecord());
    window.addEventListener('popstate', onPopState);
    const channel = supabase.channel('profiles_changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => void loadUsers())
      .subscribe();
    return () => {
      request.current++;
      cancelAnimationFrame(focusFrame.current);
      window.removeEventListener('popstate', onPopState);
      void supabase.removeChannel(channel);
    };
  }, []);

  const recordId = record?.id;
  const listedUser = users.find(user => user.id === recordId);
  useEffect(() => {
    if (!recordId || listedUser) return;
    let active = true;
    async function loadRecord(id: string) {
      try {
        const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
        if (active) setDirectUser({ id, profile: error ? null : data, error: !!error });
      } catch {
        if (active) setDirectUser({ id, profile: null, error: true });
      }
    }
    void loadRecord(recordId);
    return () => { active = false; };
  }, [recordId, listedUser, recordRetry]);

  async function loadUsers(retry = false) {
    const current = ++request.current;
    if (retry) setLoading(true);
    try {
      const { data, error } = await supabase.from('profiles').select('*').order('full_name');
      if (current !== request.current) return;
      if (error) throw error;
      setUsers(data || []);
      setLoadError(false);
      setLoading(false);
      const [accounts, employees, offices, memberships, roles, configs] = await Promise.all([
        supabase.from('user_account_email_status').select('*'),
        supabase.from('employees').select('id, user_id'),
        supabase.from('company_offices').select('id, office_name'),
        supabase.from('user_offices').select('user_id, office_id'),
        supabase.from('roles').select('id, display_name'),
        supabase.from('employee_payroll_configs').select('employee_id, reviewed_at').is('effective_to', null),
      ]);
      if (current !== request.current) return;
      const reviewed = new Set((configs.data || []).filter(item => item.reviewed_at).map(item => item.employee_id));
      const officeIds = new Map<string, string[]>();
      for (const membership of memberships.data || []) {
        officeIds.set(membership.user_id, [...(officeIds.get(membership.user_id) || []), membership.office_id]);
      }
      const payroll = new Map((data || []).map(user => [user.id, false]));
      for (const employee of employees.data || []) payroll.set(employee.user_id, reviewed.has(employee.id));
      setMetadata({
        accounts: accounts.error ? null : new Map((accounts.data || []).map(item => [item.user_id, item])),
        payroll: employees.error || configs.error ? null : payroll,
        offices: offices.error ? null : new Map((offices.data || []).map(item => [item.id, item.office_name])),
        memberships: memberships.error ? null : officeIds,
        roles: new Map((roles.data || []).map(item => [item.id, item.display_name])),
      });
    } catch {
      if (current !== request.current) return;
      setLoadError(true);
      setLoading(false);
    }
  }

  function changeRecord(next: ReturnType<typeof readRecord>) {
    const url = new URL(window.location.href);
    if (next) {
      url.searchParams.set('managedUser', next.id);
      url.searchParams.set('userSection', next.section);
    } else {
      url.searchParams.delete('managedUser');
      url.searchParams.delete('userSection');
    }
    window.history.replaceState(window.history.state, '', url);
    setRecord(next);
  }

  function openRecord(id: string, section: UserSection) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let parent = directoryRef.current?.parentElement;
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
    scrollTarget.current = parent || window;
    savedScroll.current = parent ? parent.scrollTop : window.scrollY;
    changeRecord({ id, section });
  }

  function closeRecord() {
    changeRecord(null);
    setDirectUser(undefined);
    setPendingUserSetup(undefined);
    focusFrame.current = requestAnimationFrame(() => {
      scrollTarget.current.scrollTo({ top: savedScroll.current });
      returnFocus.current?.focus({ preventScroll: true });
    });
  }

  function rolesFor(user: Profile) {
    return [
      { id: user.role_id || user.role, name: (user.role_id && metadata?.roles.get(user.role_id)) || formatRoleName(user.role) },
      ...(user.additional_role_ids || []).map(id => ({ id, name: metadata?.roles.get(id) || 'Role information unavailable' })),
    ];
  }

  function officesFor(user: Profile) {
    return [...new Set([...(metadata?.memberships?.get(user.id) || []), user.primary_office_id].filter((id): id is string => !!id))];
  }

  function setupFor(user: Profile): SetupAction[] {
    const classification = user.employment_classification;
    const account = metadata?.accounts?.get(user.id);
    const actions: SetupAction[] = [];
    if (!classification || classification === 'unreviewed') actions.push('classification');
    if (classification === 'employee' && metadata?.payroll?.get(user.id) === false) actions.push('payroll');
    if (user.is_active && metadata?.accounts && !account?.activated_at) {
      if (account?.welcome_error || !account?.welcome_sent_at) actions.push('welcome');
      else actions.push('activation');
    }
    return actions;
  }

  function setupUnavailable(user: Profile) {
    return !metadata?.accounts || (user.employment_classification === 'employee' && !metadata?.payroll);
  }

  const visibleUsers = users.filter(user => {
    const query = filters.search.trim().toLowerCase();
    return (!query || [user.full_name, user.email, user.username].some(value => value?.toLowerCase().includes(query))) &&
      (!filters.role || rolesFor(user).some(role => role.id === filters.role)) &&
      (!filters.office || officesFor(user).includes(filters.office)) &&
      (!filters.signIn || (filters.signIn === 'active') === user.is_active) &&
      (!filters.setup || (filters.setup === 'attention' ? setupFor(user).length > 0 :
        filters.setup === 'unavailable' ? setupUnavailable(user) : setupFor(user).includes(filters.setup as SetupAction)));
  });
  const attentionCount = users.filter(user => setupFor(user).length).length;
  const setFilter = (key: keyof typeof initialFilters, value: string) => setFilters(previous => ({ ...previous, [key]: value }));
  async function toggleUserStatus(userId: string, currentStatus: boolean) {
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ is_active: !currentStatus })
        .eq('id', userId);

      if (error) throw error;
      void loadUsers();
    } catch (error) {
      console.error('Error updating user status:', error);
      toast.error('Failed to update user status');
    }
  }

  async function sendAccountEmail(user: Profile, kind: 'welcome' | 'reset') {
    if (sendingAccountEmail) return;
    setSendingAccountEmail(user.id);
    try {
      const { data, error } = await supabase.functions.invoke(kind === 'welcome' ? 'send-welcome-email' : 'reset-user-password', {
        body: { email: user.email },
      });
      if (error) {
        let message = error.message;
        try { message = (await error.context?.json())?.error || message; } catch { /* Keep invocation error. */ }
        throw new Error(message);
      }
      if (!data?.success) throw new Error(data?.error || 'Email was not sent');
      if (data.warning) toast.error(data.warning);
      else toast.success(`${kind === 'welcome' ? 'Welcome' : 'Password reset'} email accepted by provider`);
      await loadUsers();
    } catch (error: any) {
      toast.error(error.message || 'Could not send email');
      await loadUsers();
    } finally {
      setSendingAccountEmail(null);
    }
  }

  async function deleteUser(userId: string, userName: string) {
    toast.confirm(
      `This permanently deletes ${userName}'s sign-in account and cannot be undone.`,
      async () => {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (!session) throw new Error('Not authenticated');

          const response = await fetch(
            `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/delete-user`,
            {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${session.access_token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ userId }),
            }
          );

          const result = await response.json();

          if (!response.ok) {
            throw new Error(result.error || 'Failed to delete user');
          }

          toast.success('User deleted successfully');
          closeRecord();
          void loadUsers();
        } catch (error: any) {
          console.error('Error deleting user:', error);
          toast.error(error.message || 'Failed to delete user');
        }
      },
      `Delete ${userName}?`
    );
  }


  const directResult = directUser?.id === recordId ? directUser : undefined;
  const editingUser = listedUser || directResult?.profile;
  const account = editingUser && metadata?.accounts?.get(editingUser.id);
  function handleUserCreated(userData: CreatedUserData) {
    setShowAddForm(false);
    setCreatedUserData(userData);
    void loadUsers();
  }

  const openCreatedUser = () => {
    if (!createdUserData) return;
    const id = createdUserData.userId;
    setCreatedUserData(null);
    setPendingUserSetup(createdUserData.pending);
    openRecord(id, createdUserData.pending?.section || 'review');
  };

  return (
    <>
      <div ref={directoryRef} hidden={!!record} className="mjv-user-directory space-y-2 text-primary">
        <header className="flex flex-wrap items-center gap-2 rounded-xl border border-subtle bg-canvas p-2.5">
          <div className="flex shrink-0 items-center gap-2 px-1">
            <h2 className="text-base font-semibold">Users</h2>
            {!loading && !loadError && <p role="status" aria-label={`${visibleUsers.length} of ${users.length} users`} className="text-sm tabular-nums text-muted">
              {visibleUsers.length === users.length ? users.length : `${visibleUsers.length} of ${users.length}`}
            </p>}
          </div>
          {!loading && !loadError && (
            <label className={control + ' flex min-w-0 flex-[1_1_12rem] items-center gap-2'}>
              <Search className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="sr-only">Search users</span>
              <input className="w-full min-w-0 bg-transparent" value={filters.search} type="search" placeholder="Search name, email, or username" onChange={event => setFilter('search', event.target.value)} />
            </label>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {!loading && !loadError && <>
              <button type="button" className={control + ' inline-flex items-center gap-2'} aria-expanded={showFilters} aria-controls="user-directory-filters" onClick={() => setShowFilters(value => !value)}>
                <SlidersHorizontal className="size-4" aria-hidden /> Filters
              </button>
              {attentionCount > 0 && <button type="button" className={control + ' inline-flex items-center gap-2'} aria-pressed={filters.setup === 'attention'} onClick={() => {
                setFilters(previous => previous.setup === 'attention' ? initialFilters : { ...initialFilters, setup: 'attention' });
                setShowFilters(true);
              }}>
                <AlertCircle className="size-4 text-amber-600" aria-hidden /> Needs attention ({attentionCount})
              </button>}
            </>}
            <button type="button" className={primary} onClick={() => { setFullSetup(false); setShowAddForm(true); }}><Plus className="size-4" aria-hidden /> Add User</button>
          </div>
        </header>

        {loading ? <p role="status" className="p-6 text-muted">Loading users…</p> :
          loadError ? <div role="alert" className="rounded-xl border border-subtle bg-canvas p-6">
            <p>Users could not be loaded.</p>
            <button type="button" className={control + ' mt-3'} onClick={() => void loadUsers(true)}>Retry</button>
          </div> : <>
            {showFilters && <div id="user-directory-filters" className="mjv-user-filters rounded-xl border border-subtle bg-canvas p-4">
              <label className="text-sm">Role
                <select aria-label="Role" className={control} value={filters.role} onChange={event => setFilter('role', event.target.value)}>
                  <option value="">All roles</option>
                  {[...new Map(users.flatMap(user => rolesFor(user).map(role => [role.id, role.name] as const))).entries()]
                    .sort((a, b) => a[1].localeCompare(b[1]))
                    .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label className="text-sm">Office
                <select aria-label="Office" className={control} value={filters.office} onChange={event => setFilter('office', event.target.value)}>
                  <option value="">All offices</option>
                  {[...(metadata?.offices || [])].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label className="text-sm">Sign-in status
                <select aria-label="Sign-in status" className={control} value={filters.signIn} onChange={event => setFilter('signIn', event.target.value)}>
                  <option value="">Any status</option><option value="active">Enabled</option><option value="inactive">Suspended</option>
                </select>
              </label>
              <label className="text-sm">Setup status
                <select aria-label="Setup status" className={control} value={filters.setup} onChange={event => setFilter('setup', event.target.value)}>
                  <option value="">Any status</option><option value="attention">Needs attention</option>
                  {Object.entries(setupActions).map(([value, action]) => <option key={value} value={value}>{action.title}</option>)}
                  <option value="unavailable">Information unavailable</option>
                </select>
              </label>
              <button type="button" className={control + ' justify-self-start self-end'} onClick={() => setFilters(initialFilters)}>Clear filters</button>
            </div>}

            {visibleUsers.length ? <div className="rounded-xl border border-subtle bg-canvas">
              <table className="mjv-user-table w-full text-left text-sm [&_th:first-child]:rounded-tl-xl [&_th:last-child]:rounded-tr-xl">
                <thead className="border-b border-subtle bg-surface text-xs text-muted">
                  <tr><th scope="col">User</th><th scope="col">Roles and office</th><th scope="col">Sign-in status</th><th scope="col">Next setup action</th><th scope="col">Actions</th></tr>
                </thead>
                <tbody>
                  {visibleUsers.map(user => {
                    const officeNames = officesFor(user).map(id => metadata?.offices?.get(id)).filter(Boolean);
                    const next = setupFor(user)[0];
                    return <tr key={user.id} className="border-t border-subtle">
                      <td>
                        <button className="text-left font-semibold hover:underline" type="button" onClick={() => openRecord(user.id, 'review')}>{user.full_name}</button>
                        <div className="text-xs text-muted">{user.email}</div>
                      </td>
                      <td><span>{rolesFor(user).map(role => role.name).join(', ')}</span><div className="text-xs text-muted">{!metadata?.offices || !metadata?.memberships ? 'Office information unavailable' : officeNames.join(', ') || 'No office assigned'}</div></td>
                      <td><span className="inline-flex items-center gap-2"><span className={`size-2 rounded-full ${user.is_active ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />{user.is_active ? 'Sign-in enabled' : 'Sign-in suspended'}</span></td>
                      <td>{next ? <button type="button" className="text-left underline underline-offset-2" onClick={() => openRecord(user.id, setupActions[next].section)}>{setupActions[next].title}</button> :
                        <span className="text-muted">{setupUnavailable(user) ? 'Setup information unavailable' : 'No action needed'}</span>}</td>
                      <td>
                        <details className="relative">
                          <summary className={control + ' cursor-pointer'} aria-label={`Actions for ${user.full_name}`}>Actions</summary>
                          <div className="mjv-user-actions z-10 min-w-40 rounded-lg border border-subtle bg-canvas p-1 shadow-lg">
                            <button type="button" onClick={() => openRecord(user.id, 'profile')}>Edit profile</button>
                            <button type="button" onClick={() => openRecord(user.id, 'access')}>Manage access</button>
                          </div>
                        </details>
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div> : <div className="rounded-xl border border-subtle bg-canvas p-8 text-center">
              <h3 className="font-semibold">{users.length ? 'No matching users' : 'No users yet'}</h3>
              {users.length > 0 && <button className={control + ' mt-3'} type="button" onClick={() => setFilters(initialFilters)}>Clear search and filters</button>}
            </div>}
          </>}
      </div>

      {record && !editingUser && <div className="rounded-xl border border-subtle bg-canvas p-5">
        <p role="status">{!directResult ? 'Loading user…' : directResult.error ? 'The user could not be loaded.' : 'This user is unavailable.'}</p>
        {directResult?.error && <button type="button" className={control + ' mt-3'} onClick={() => { setDirectUser(undefined); setRecordRetry(value => value + 1); }}>Retry</button>}
        <button type="button" className={control + ' mt-3'} onClick={closeRecord}>Back to users</button>
      </div>}

      {editingUser && record && <EditUserForm
        key={editingUser.id}
        user={editingUser}
        section={record.section}
        initialPageChanges={pendingUserSetup?.pageChanges}
        onSectionChange={section => changeRecord({ id: editingUser.id, section })}
        onClose={closeRecord}
        onSuccess={() => { toast.success('User changes saved'); void loadUsers(); }}
        onNavigate={onNavigate}
        accountActions={<details className="relative">
          <summary className={control + ' cursor-pointer'}>Account actions</summary>
          <div className="mjv-user-account-actions z-20 min-w-52 rounded-lg border border-subtle bg-canvas p-1 shadow-lg">
            <button type="button" disabled={!!sendingAccountEmail || !editingUser.is_active} onClick={() => void sendAccountEmail(editingUser, 'welcome')}>{account?.welcome_sent_at ? 'Resend welcome email' : 'Send welcome email'}</button>
            <button type="button" disabled={!!sendingAccountEmail || !editingUser.is_active} onClick={() => void sendAccountEmail(editingUser, 'reset')}>Send password reset</button>
            <button type="button" onClick={() => {
              if (editingUser.is_active) {
                toast.confirm(`${editingUser.full_name} will lose sign-in access until it is restored.`, () => toggleUserStatus(editingUser.id, true), `Suspend sign-in for ${editingUser.full_name}?`);
              } else void toggleUserStatus(editingUser.id, false);
            }}>{editingUser.is_active ? 'Suspend sign-in' : 'Restore sign-in'}</button>
            <button type="button" onClick={() => void deleteUser(editingUser.id, editingUser.full_name)}>Delete user</button>
          </div>
        </details>}
        overview={<div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-subtle bg-surface p-4">
            <h3 className="font-semibold">Account status</h3>
            <dl className="mt-3 space-y-3 text-sm">
              <div><dt className="text-muted">Sign-in</dt><dd>{editingUser.is_active ? 'Enabled' : 'Suspended'}</dd></div>
              <div><dt className="text-muted">Welcome email</dt><dd>{!metadata?.accounts ? 'Unavailable' : account?.welcome_sent_at ? new Date(account.welcome_sent_at).toLocaleString() : 'No send recorded'}</dd></div>
              {account?.welcome_error && <div><dt className="text-muted">Welcome email error</dt><dd>{account.welcome_error}</dd></div>}
              <div><dt className="text-muted">Activation</dt><dd>{!metadata?.accounts ? 'Unavailable' : account?.activated_at ? new Date(account.activated_at).toLocaleString() : 'No activation recorded'}</dd></div>
            </dl>
          </section>
          <section className="rounded-xl border border-subtle bg-surface p-4">
            <h3 className="font-semibold">Setup</h3>
            <p className="mt-3 text-sm">
              <span className="text-muted">Employment classification </span>
              {editingUser.employment_classification === 'employee' ? 'Employee' :
                editingUser.employment_classification === 'non_employee' ? 'Non-employee' :
                editingUser.employment_classification === 'unreviewed' ? 'Unreviewed' : 'Unavailable'}
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {setupFor(editingUser).filter(action => setupActions[action].section !== 'review').map(action => <li key={action}>
                <button type="button" className="underline" onClick={() => changeRecord({ id: editingUser.id, section: setupActions[action].section })}>{setupActions[action].title}</button>
              </li>)}
              {setupFor(editingUser).includes('welcome') && <li><button type="button" className="underline" disabled={!!sendingAccountEmail} onClick={() => void sendAccountEmail(editingUser, 'welcome')}>Send welcome email</button></li>}
              {setupFor(editingUser).includes('activation') && <li>Awaiting activation</li>}
              {setupUnavailable(editingUser) && <li className="text-muted">Some setup information is unavailable.</li>}
              {!setupFor(editingUser).length && !setupUnavailable(editingUser) && <li className="text-muted">No setup actions needed.</li>}
            </ul>
          </section>
        </div>}
      />}

      {showAddForm && (fullSetup ? <AddUserForm onClose={() => setShowAddForm(false)} onSuccess={handleUserCreated} /> :
        <InviteUserForm onClose={() => setShowAddForm(false)} onFullSetup={() => setFullSetup(true)} onSuccess={handleUserCreated} />)}
      {createdUserData && <UserCreatedConfirmation userData={createdUserData} onOpenUser={openCreatedUser} onClose={() => {
        setCreatedUserData(null);
        void loadUsers();
      }} />}
    </>
  );
}

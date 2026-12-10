import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mail } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { CreatedUserData } from './AddUserForm';
import { AdditionalUserRoles, UserPickerEligibility } from './UserSetup';
import { sendUserWelcomeEmail } from './UserCreatedConfirmation';

interface RoleOption { id: string; role_key: string; display_name: string }
interface OfficeOption { id: string; office_name: string }

export function InviteUserForm({ onClose, onFullSetup, onSuccess }: {
  onClose: () => void;
  onFullSetup: () => void;
  onSuccess: (user: CreatedUserData) => void;
}) {
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [offices, setOffices] = useState<OfficeOption[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [primaryId, setPrimaryId] = useState('');
  const [additionalIds, setAdditionalIds] = useState<string[]>([]);
  const [officeId, setOfficeId] = useState('');
  const [pickers, setPickers] = useState({ is_technician: false, is_sales_rep: false });
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState(false);
  const [submitting, setSubmitting] = useState<'invite' | 'create' | null>(null);
  const [error, setError] = useState<string>();
  const submitted = useRef(false);

  useEffect(() => {
    let active = true;
    async function loadOptions() {
      try {
        const [roleResult, officeResult] = await Promise.all([
          supabase.from('roles').select('id, role_key, display_name').eq('is_active', true).order('display_name'),
          supabase.from('company_offices').select('id, office_name').order('office_name'),
        ]);
        if (roleResult.error || officeResult.error) throw new Error('Unable to load roles and offices.');
        if (!active) return;
        setRoles(roleResult.data || []);
        setOffices(officeResult.data || []);
      } catch {
        if (active) setLoadingError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadOptions();
    return () => { active = false; };
  }, []);

  const role = primaryId === 'no_role' ? { id: '', role_key: 'no_role', display_name: 'No role — individual access' } : roles.find(item => item.id === primaryId);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted.current || !role || !name.trim()) return;
    const mode = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'create' ? 'create' : 'invite';
    submitted.current = true;
    setSubmitting(mode);
    setError(undefined);
    const identity = { email: email.trim(), full_name: name.trim() };

    try {
      const { data, error: createError } = await supabase.functions.invoke('create-user', {
        body: {
          ...identity, password_setup_by_email: true, role: role.role_key, role_id: role.id || null,
          additional_role_ids: additionalIds, office_ids: officeId ? [officeId] : [], ...pickers,
        },
      });
      if (createError) {
        let message = createError.message;
        try { message = (await createError.context?.json())?.error || message; } catch { /* Keep invocation error. */ }
        throw new Error(message);
      }
      if (!data?.success || !data.user?.id) throw new Error(data?.error || 'The account could not be created.');

      let invitation: CreatedUserData['invitation'];
      if (mode === 'invite') {
        try {
          invitation = { accepted: true, message: await sendUserWelcomeEmail(identity) };
        } catch (failure) {
          invitation = { accepted: false, message: failure instanceof Error ? failure.message : 'The invitation could not be sent.' };
        }
      }
      onSuccess({
        ...identity, userId: data.user.id, role: role.role_key,
        classification: 'unreviewed', departmentNames: [], invitation,
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The account could not be created.');
    } finally {
      submitted.current = false;
      setSubmitting(null);
    }
  }

  const canSubmit = !loading && !loadingError && !submitting && !!role && !!name.trim() && !!email.trim();
  const field = 'mjv-user-control w-full rounded-lg border border-subtle bg-canvas px-3 text-sm text-primary';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <section role="dialog" aria-modal="true" aria-labelledby="invite-user-title" className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-xl border border-subtle bg-canvas text-primary shadow-xl">
        <header className="border-b border-subtle px-4 py-3">
          <h2 id="invite-user-title" className="text-lg font-semibold">Add User</h2>
          <p className="text-sm text-muted">Choose the user’s role and office. You can send a password setup link now or from their record later.</p>
        </header>
        <form onSubmit={createUser}>
          <fieldset disabled={!!submitting} className="min-w-0 space-y-3 p-4">
            {(error || loadingError) && <p role="alert" className="rounded-lg bg-dangerSoft p-3 text-sm text-danger">{error || 'Roles and offices could not be loaded. Reopen the invite to retry.'}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">Full name<input className={field} autoComplete="name" required value={name} onChange={e => setName(e.target.value)} /></label>
              <label className="space-y-1 text-sm">Email<input className={field} type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
              <label className="space-y-1 text-sm">Primary role<select aria-label="Primary role" className={field} required value={primaryId} onChange={e => {
                const selected = roles.find(item => item.id === e.target.value);
                setPrimaryId(e.target.value);
                setAdditionalIds(previous => e.target.value === "no_role" ? [] : previous.filter(id => id !== e.target.value));
                setPickers({ is_technician: selected?.role_key === 'tech', is_sales_rep: selected?.role_key === 'sales' });
              }}>
                <option value="">{loading ? 'Loading roles…' : 'Choose role'}</option>
                <option value="no_role">No role — individual access</option>
                {roles.map(item => <option key={item.id} value={item.id}>{item.display_name}</option>)}
              </select></label>
              <label className="space-y-1 text-sm">Office<select aria-label="Office" className={field} value={officeId} onChange={e => setOfficeId(e.target.value)}>
                <option value="">No office assigned</option>
                {offices.map(office => <option key={office.id} value={office.id}>{office.office_name}</option>)}
              </select></label>
            </div>
            {role && !role.id && <p className="rounded-lg bg-surface p-3 text-sm text-secondary">No inherited page access. Use Full setup to choose individual pages now, or open the user after creation.</p>}
            {role?.id && <AdditionalUserRoles roles={roles} primaryRoleId={primaryId} value={additionalIds} onChange={setAdditionalIds} />}
            {role && <UserPickerEligibility value={pickers} onChange={(key, enabled) => setPickers(previous => ({ ...previous, [key]: enabled }))} />}
          </fieldset>
          <footer className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-subtle bg-canvas p-3">
            <button type="button" disabled={!!submitting} onClick={onFullSetup} className="mjv-user-control px-2 text-sm underline">Full setup</button>
            <button type="button" disabled={!!submitting} onClick={onClose} className="mjv-user-control ml-auto px-3 text-sm">Cancel</button>
            <button type="submit" name="create-mode" value="invite" disabled={!canSubmit} className="mjv-user-control inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <Mail aria-hidden className="size-4" /> {submitting === 'invite' ? 'Sending…' : 'Send Invite'}
            </button>
            <button type="submit" name="create-mode" value="create" disabled={!canSubmit} className="mjv-user-control rounded-lg border border-subtle px-3 text-sm font-medium disabled:opacity-50">
              {submitting === 'create' ? 'Creating…' : 'Create Without Invite'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}


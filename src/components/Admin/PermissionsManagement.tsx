import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

interface UserSummary {
  id: string;
  full_name: string;
  email: string;
}

export function PermissionsManagement({ onManageAccess }: { onManageAccess: (id: string) => void }) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await supabase.from('profiles').select('id, full_name, email').order('full_name');
        if (error) throw error;
        if (!active) return;
        setUsers(data || []);
        setStatus('loaded');
      } catch {
        if (active) setStatus('error');
      }
    }
    void load();
    return () => { active = false; };
  }, [attempt]);

  return (
    <section className="space-y-4 text-primary">
      <div>
        <h2 className="text-lg font-semibold">Individual access</h2>
        <p className="text-sm text-muted">Choose a user to manage their access. Use Roles to change shared defaults.</p>
      </div>
      {status === 'loading' && <p role="status">Loading users…</p>}
      {status === 'error' && <div role="alert">
        <p>Users could not be loaded.</p>
        <button type="button" className="min-h-11 underline" onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>Retry</button>
      </div>}
      {status === 'loaded' && (users.length ? <ul className="divide-y divide-subtle rounded-xl border border-subtle">
        {users.map(user => <li key={user.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0 break-words">
            <div className="font-medium">{user.full_name}</div>
            <div className="text-sm text-muted">{user.email}</div>
          </div>
          <button type="button" className="min-h-11 rounded-lg border border-subtle px-3 text-sm" onClick={() => onManageAccess(user.id)}>Manage access</button>
        </li>)}
      </ul> : <p>No users yet.</p>)}
    </section>
  );
}

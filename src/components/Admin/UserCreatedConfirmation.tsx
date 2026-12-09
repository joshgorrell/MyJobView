import { useState } from 'react';
import { CheckCircle, Mail } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { CreatedUserData } from './AddUserForm';

interface Props {
  userData: CreatedUserData;
  onOpenUser: () => void;
  onClose: () => void;
}

export async function sendUserWelcomeEmail(user: { email: string; full_name: string }) {
  const { data, error } = await supabase.functions.invoke('send-welcome-email', {
    body: { email: user.email, full_name: user.full_name },
  });
  if (error) {
    let message = error.message;
    try { message = (await error.context?.json())?.error || message; } catch { /* Keep invocation error. */ }
    throw new Error(message);
  }
  if (!data?.success) throw new Error(data?.error || 'Welcome email could not be sent.');
  return typeof data.warning === 'string' ? data.warning : undefined;
}

export function UserCreatedConfirmation({ userData, onOpenUser, onClose }: Props) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(userData.invitation?.accepted ?? false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(userData.invitation?.message);

  async function sendWelcomeEmail() {
    setSending(true);
    setErrorMessage(undefined);
    try {
      setErrorMessage(await sendUserWelcomeEmail(userData));
      setSent(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Welcome email could not be sent.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="user-created-title" className="w-full max-w-md max-h-[90dvh] overflow-y-auto break-words rounded-xl border border-subtle bg-canvas p-5 text-primary shadow-xl">
        <CheckCircle className="mb-3 size-8 text-emerald-600" aria-hidden />
        <h2 id="user-created-title" className="text-xl font-semibold">{userData.invitation && sent ? "Invitation sent" : "User created"}</h2>
        <p className="mt-2 font-medium">{userData.full_name}</p>
        <p className="text-sm text-muted">{userData.email}</p>
        {userData.pending && <p role="alert" className="mt-4 rounded-lg border border-subtle bg-surface p-3 text-sm">
          The account exists. Open the user to finish setup. {userData.pending.message}
        </p>}
        {userData.classification === 'unreviewed' && <p className="mt-3 text-sm text-muted">Open the user to review employment, payroll, and timekeeping setup.</p>}
        {sent && <p role="status" className="mt-4 text-sm">The email provider accepted the welcome email.</p>}
        {errorMessage && <p role="alert" className="mt-4 rounded-lg border border-subtle bg-surface p-3 text-sm">{errorMessage}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" disabled={sending || sent} onClick={() => void sendWelcomeEmail()} className="mjv-user-control inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white disabled:opacity-50">
            <Mail className="size-4" aria-hidden />
            {sending ? 'Sending…' : sent ? 'Welcome email sent' : errorMessage ? 'Retry welcome email' : 'Send welcome email'}
          </button>
          <button type="button" onClick={onOpenUser} className="mjv-user-control rounded-lg border border-subtle px-3 text-sm">Open user</button>
          <button type="button" onClick={onClose} className="mjv-user-control px-3 text-sm">Done</button>
        </div>
      </section>
    </div>
  );
}

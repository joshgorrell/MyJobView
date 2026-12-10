import type { InputHTMLAttributes } from 'react';
import { Check, X } from 'lucide-react';

export function PermissionStatus({ allowed, label = allowed ? 'Allowed' : 'Denied' }: {
  allowed: boolean;
  label?: string;
}) {
  const Icon = allowed ? Check : X;
  return (
    <span className="inline-flex items-center gap-1.5" title={label}>
      <span className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md ${allowed
        ? 'bg-successSoft text-success'
        : 'bg-dangerSoft text-danger'}`}>
        <Icon aria-hidden className="size-4" strokeWidth={2.5} />
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PermissionToggle({ checked, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked'> & { checked: boolean }) {
  return (
    <span className="relative inline-flex shrink-0">
      <input {...props} type="checkbox" checked={checked} className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
      <span aria-hidden className="pointer-events-none rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-disabled:opacity-60">
        <PermissionStatus allowed={checked} />
      </span>
    </span>
  );
}

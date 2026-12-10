import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ProposalFlowDialogProps {
  children: ReactNode;
  className: string;
  labelledBy?: string;
  label?: string;
  onDismiss?: () => void;
}

export function ProposalFlowDialog({ children, className, labelledBy, label, onDismiss }: ProposalFlowDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return createPortal(
    <dialog ref={dialogRef} aria-labelledby={labelledBy} aria-label={label}
      className={`fixed inset-0 pointer-events-auto p-0 text-white backdrop:bg-black/70 backdrop:backdrop-blur-sm ${className}`}
      onCancel={event => { event.preventDefault(); onDismiss?.(); }}>
      {children}
    </dialog>,
    document.body,
  );
}

export function ProposalFlowHeader({ titleId, title, subtitle, onClose, busy = false }: {
  titleId: string;
  title: string;
  subtitle: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-sky-900 bg-gradient-to-r from-[#0b1724] to-[#10283e] px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
      <img src="/MJV_icon.PNG" alt="" className="h-10 w-10 shrink-0 object-contain sm:h-12 sm:w-12" />
      <div className="min-w-0 flex-1 border-l border-slate-600 pl-3 sm:pl-4">
        <h2 id={titleId} className="text-xl font-bold text-white sm:text-2xl">{title}</h2>
        <p className="mt-1 break-words text-sm text-slate-300">{subtitle}</p>
      </div>
      <button type="button" aria-label="Close" onClick={onClose} disabled={busy}
        className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50">
        <X className="h-5 w-5" />
      </button>
    </header>
  );
}

import { useId, useRef, useState } from 'react';
import { Download, ExternalLink, Link2, Mail, Printer, Send, X } from 'lucide-react';
import { notify } from '../../lib/feedback';
import { supabase } from '../../lib/supabase';
import type { SalesOrderFull } from './SalesOrderDetail';

type DocumentAction = 'download' | 'print' | 'email';

export function SalesOrderDocumentActions({ order, onViewPortal }: { order: SalesOrderFull; onViewPortal?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [feedback, setFeedback] = useState('');
  const [manualLink, setManualLink] = useState('');
  const [activeAction, setActiveAction] = useState<DocumentAction | null>(null);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);
  const recipient = order.contact?.email?.trim();
  const buttonClass = 'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-primary hover:bg-elevated disabled:opacity-50';

  async function copyLink() {
    const destination = new URL('/portal/dashboard', window.location.origin);
    destination.searchParams.set('tab', 'sales-orders');
    destination.searchParams.set('orderId', order.id);
    const login = new URL('/portal', destination.origin);
    login.searchParams.set('redirect', destination.pathname + destination.search);
    try {
      await navigator.clipboard.writeText(login.href);
      setManualLink('');
      setFeedback('Portal link copied.');
    } catch {
      setManualLink(login.href);
      setFeedback('Select the portal link to copy it.');
    }
  }

  async function run(action: DocumentAction) {
    if (activeAction) return;
    setFeedback('');
    if (action === 'email' && !confirmEmail) return;

    const printWindow = action === 'print' ? window.open('', '_blank') : null;
    if (action === 'print' && !printWindow) {
      setFeedback('Allow pop-ups to open the sales order print view.');
      return;
    }

    if (printWindow) {
      printWindow.opener = null;
      printWindow.document.body.textContent = 'Preparing sales order…';
    }
    setActiveAction(action);
    try {
      const { data, error } = await supabase.functions.invoke('sales-order-document', {
        body: { orderId: order.id, action: action === 'email' ? 'email' : 'document', recipient: action === 'email' ? confirmEmail : undefined },
      });
      if (error) {
        const details = await error.context?.json?.().catch(() => null);
        throw new Error(details?.error || 'The sales order document is unavailable. Try again.');
      }
      if (action === 'email') {
        if (!data?.sent) throw new Error('Email delivery could not be confirmed.');
        setConfirmEmail(null);
        dialog.current?.close();
        notify(`Sales order emailed to ${confirmEmail}.`, { tone: 'success' });
        return;
      }
      if (typeof data?.html !== 'string' || typeof data?.filename !== 'string') {
        throw new Error('The sales order document is unavailable. Try again.');
      }
      if (printWindow) {
        if (printWindow.closed) return;
        printWindow.document.open();
        printWindow.document.write(data.html);
        printWindow.document.close();
        const printButton = printWindow.document.createElement('button');
        printButton.type = 'button';
        printButton.textContent = 'Print / Save as PDF';
        printButton.className = 'print-action';
        printButton.addEventListener('click', () => printWindow.print());
        printWindow.document.body.prepend(printButton);
        printWindow.focus();
        printWindow.print();
      } else {
        const url = URL.createObjectURL(new Blob([data.html], { type: 'text/html;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = data.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    } catch (error) {
      printWindow?.close();
      setFeedback(error instanceof Error ? error.message : 'Unable to prepare the sales order.');
    } finally {
      setActiveAction(null);
    }
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-subtle px-2.5 text-xs font-medium text-primary hover:bg-elevated"
        onClick={() => dialog.current?.showModal()}>
        <Send className="size-3.5" />Send
      </button>
      <dialog ref={dialog} aria-labelledby={titleId}
        className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-xs overflow-y-auto rounded-xl border border-subtle bg-surface p-4 text-primary shadow-xl backdrop:bg-black/60"
        onClose={() => { setConfirmEmail(null); setFeedback(''); setManualLink(''); }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-base font-semibold">Send Sales Order</h2>
            <p className="text-xs text-muted">{order.order_number}</p>
          </div>
          <button type="button" aria-label="Close" className="rounded p-1.5 hover:bg-elevated"
            onClick={() => dialog.current?.close()}><X className="size-4" /></button>
        </div>
        <div className="mt-3" aria-busy={activeAction !== null}>
          <button type="button" className={buttonClass} disabled={!!activeAction || !recipient}
            title={recipient ? undefined : 'Add an email address to the customer record first'}
            onClick={() => { setFeedback(''); setConfirmEmail(recipient ?? null); }}>
            <Mail className="size-4" />Email Sales Order
          </button>
          {confirmEmail && (
            <div className="mx-2 my-1 rounded-lg border border-subtle p-2 text-xs text-secondary">
              <p className="break-all">Send to {confirmEmail}?</p>
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={!!activeAction} className="rounded bg-blue-600 px-2 py-1.5 font-medium text-white disabled:opacity-50"
                  onClick={() => void run('email')}>{activeAction === 'email' ? 'Sending…' : 'Send Email'}</button>
                <button type="button" disabled={!!activeAction} className="rounded px-2 py-1.5 hover:bg-elevated"
                  onClick={() => setConfirmEmail(null)}>Cancel</button>
              </div>
            </div>
          )}
          <button type="button" className={buttonClass} disabled={!!activeAction} onClick={() => void run('download')}>
            <Download className="size-4" />{activeAction === 'download' ? 'Preparing…' : 'Download'}
          </button>
          <button type="button" className={buttonClass} disabled={!!activeAction} onClick={() => void run('print')}>
            <Printer className="size-4" />{activeAction === 'print' ? 'Preparing…' : 'Print'}
          </button>
          <button type="button" className={buttonClass} disabled={!!activeAction} onClick={() => void copyLink()}>
            <Link2 className="size-4" />Copy Link
          </button>
          <button type="button" className={buttonClass} disabled={!!activeAction || !onViewPortal}
            onClick={() => { dialog.current?.close(); onViewPortal?.(); }}>
            <ExternalLink className="size-4" />View in Portal
          </button>
        </div>
        {feedback && <p role="status" className="mt-2 px-2 text-xs text-secondary">{feedback}</p>}
        {manualLink && <input aria-label="Portal link" readOnly value={manualLink} onFocus={event => event.currentTarget.select()}
          className="mt-2 w-full rounded border border-subtle bg-canvas p-2 text-xs text-primary" />}
      </dialog>
    </>
  );
}

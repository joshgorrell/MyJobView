import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Mail, Printer } from 'lucide-react';
import { notify } from '../../lib/feedback';
import { supabase } from '../../lib/supabase';
import ConfirmModal from '../ui/ConfirmModal';
import type { SalesOrderFull } from './SalesOrderDetail';

type DocumentAction = 'download' | 'print' | 'email';

export function SalesOrderDocumentActions({ order }: { order: SalesOrderFull }) {
  const [activeAction, setActiveAction] = useState<DocumentAction | null>(null);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);
  const recipient = order.contact?.email?.trim();
  const buttonClass = 'inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-secondary hover:bg-elevated hover:text-primary disabled:opacity-50';

  async function run(action: DocumentAction) {
    if (activeAction) return;
    if (action === 'email' && !confirmEmail) return;

    const printWindow = action === 'print' ? window.open('', '_blank') : null;
    if (action === 'print' && !printWindow) {
      notify('Allow pop-ups to open the sales order print view.', { tone: 'error' });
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
      if (action === 'email') throw error;
      notify(error instanceof Error ? error.message : 'Unable to prepare the sales order.', { tone: 'error' });
    } finally {
      setActiveAction(null);
    }
  }

  return (
    <div role="group" aria-label="Sales order document" aria-busy={activeAction !== null}
      className="flex flex-wrap items-center rounded-lg border border-subtle">
      <button type="button" className={buttonClass} disabled={!!activeAction || !recipient}
        title={recipient ? 'Send sales order by email' : 'Add an email address to the customer record first'}
        onClick={() => setConfirmEmail(recipient ?? null)}>
        <Mail className="size-3.5" />{activeAction === 'email' ? 'Sending…' : 'Send'}
      </button>
      <button type="button" className={buttonClass} disabled={!!activeAction} onClick={() => void run('download')}>
        <Download className="size-3.5" />{activeAction === 'download' ? 'Preparing…' : 'Download'}
      </button>
      <button type="button" className={buttonClass} disabled={!!activeAction} onClick={() => void run('print')}>
        <Printer className="size-3.5" />{activeAction === 'print' ? 'Preparing…' : 'Print'}
      </button>
      {confirmEmail && createPortal(
        <ConfirmModal isOpen title="Send Sales Order" variant="neutral" confirmLabel="Send Email"
          message={`Send ${order.order_number} to ${confirmEmail}?`}
          onConfirm={() => run('email')} onCancel={() => setConfirmEmail(null)} />,
        document.body,
      )}
    </div>
  );
}

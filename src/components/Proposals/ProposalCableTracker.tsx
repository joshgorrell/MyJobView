import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { createWorkspacePortal } from '../ui/workspacePortal';
import { CableNoteInput } from '../Projects/CableNoteInput';

interface Cable {
  ordinal: number;
  note: string;
  source_key: string;
  prefix: string;
  sequence: number;
}

interface ProposalCableTrackerProps {
  proposalId: string;
  lines: { id: string; description: string; room: string }[];
  onClose?: () => void;
}

export default function ProposalCableTracker({ proposalId, lines, onClose }: ProposalCableTrackerProps) {
  const [rows, setRows] = useState<Cable[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRows([]);

    async function load() {
      try {
        const cables: Cable[] = [];
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase.from('proposal_cable_records')
            .select('source_key,prefix,sequence,ordinal,note')
            .eq('proposal_id', proposalId).eq('retired', false)
            .order('prefix').order('sequence').range(offset, offset + pageSize - 1);
          if (error) throw error;
          cables.push(...(data || []));
          if (!data || data.length < pageSize) break;
        }
        if (active) setRows(cables);
      } catch (error) {
        if (active) setError((error as { message?: string }).message || 'Cable list unavailable');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => { active = false; };
  }, [proposalId]);

  useEffect(() => {
    if (!onClose) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  const linesById = new Map(lines.map(line => [line.id, line]));
  const content = (
    <div className="min-w-0 overflow-auto">
      {error && <p role="alert">{error}</p>}
      {loading && <p>Loading cables…</p>}
      {!loading && !error && rows.length === 0 && <p>No tracked cables in this proposal.</p>}
      {rows.length > 0 && (
        <>
          <p className="mb-3 text-sm text-muted">{rows.length} cable runs</p>
          <table className="w-full min-w-[540px] text-left text-sm">
            <thead>
              <tr>
                <th>Wire Label</th>
                <th className="px-2">Room</th>
                <th>Wire / Model</th>
                <th className="w-[40%]">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(cable => {
                const line = linesById.get(cable.source_key);
                const label = cable.prefix + '-' + String(cable.sequence).padStart(3, '0');
                return (
                  <tr key={label} className="border-b border-subtle">
                    <td className="py-2 font-medium">{label}</td>
                    <td className="px-2">{line?.room || 'Unassigned'}</td>
                    <td>{line?.description || 'Product details unavailable'}</td>
                    <td>
                      <CableNoteInput proposalId={proposalId} sourceKey={cable.source_key}
                        ordinal={cable.ordinal} label={label} note={cable.note}
                        onSaved={note => setRows(current => current.map(row =>
                          row.source_key === cable.source_key && row.ordinal === cable.ordinal
                            ? { ...row, note }
                            : row
                        ))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );

  if (!onClose) {
    return (
      <section>
        <h2 className="mb-3 text-lg font-semibold">Cable Tracker</h2>
        {content}
      </section>
    );
  }

  return createWorkspacePortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3">
      <section role="dialog" aria-modal="true" aria-label="Cable Tracker" className="flex max-h-[85dvh] w-full min-w-0 max-w-4xl flex-col rounded-xl bg-canvas text-primary">
        <header className="flex items-center justify-between border-b border-subtle p-4">
          <h2 className="font-semibold">Cable Tracker</h2>
          <button type="button" onClick={onClose} autoFocus>Close</button>
        </header>
        <div className="min-h-0 min-w-0 overflow-auto p-4">{content}</div>
      </section>
    </div>,
    document.body,
  );
}

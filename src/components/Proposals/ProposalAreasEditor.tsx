import { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';

interface ProposalAreasEditorProps {
  areas: { id: string; name: string }[];
  readOnly: boolean;
  busy: boolean;
  loadError: boolean;
  onRetry: () => Promise<void>;
  onAdd: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onReorder: (ids: string[]) => Promise<boolean>;
}

const nameInputClass = 'min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500';
const actionClass = 'flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30';

export default function ProposalAreasEditor({
  areas, readOnly, busy, loadError, onRetry, onAdd, onRename, onReorder,
}: ProposalAreasEditorProps) {
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  function moveArea(index: number, offset: number) {
    const ids = areas.map(area => area.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + offset, 0, moved);
    void onReorder(ids);
  }

  return (
    <section aria-label="Proposal areas" className="space-y-3" aria-busy={busy}>
      <h2 className="text-lg font-semibold text-gray-900">Proposal Areas</h2>
      {loadError ? (
        <div role="alert" className="flex items-center gap-3 text-sm">
          <span>Could not load proposal areas.</span>
          <button type="button" onClick={() => void onRetry()} className="font-medium text-blue-700">Retry</button>
        </div>
      ) : (
        <>
          {!readOnly && (
            <form className="flex flex-wrap gap-2" onSubmit={async event => {
              event.preventDefault();
              if (newName.trim() && await onAdd(newName.trim())) setNewName('');
            }}>
              <input aria-label="New area name" placeholder="Area name" value={newName}
                onChange={event => setNewName(event.target.value)} disabled={busy} className={nameInputClass} />
              <button type="submit" disabled={busy || !newName.trim()}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
                <Plus aria-hidden="true" className="h-4 w-4" />
                Add Area
              </button>
            </form>
          )}
          {areas.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">No areas yet.</p>
          ) : (
            <ol className="divide-y divide-gray-200 rounded-lg border border-gray-200">
              {areas.map((area, index) => (
                <li key={area.id} className="flex min-h-12 items-center gap-1 px-2 sm:px-3">
                  {editing?.id === area.id && !readOnly ? (
                    <form className="flex w-full flex-wrap items-center gap-2 py-1" onSubmit={async event => {
                      event.preventDefault();
                      if (editing.name.trim() && await onRename(area.id, editing.name.trim())) setEditing(null);
                    }} onKeyDown={event => {
                      if (event.key === 'Escape' && !busy) setEditing(null);
                    }}>
                      <input autoFocus aria-label="Area name" value={editing.name} disabled={busy}
                        onChange={event => setEditing({ id: area.id, name: event.target.value })} className={nameInputClass} />
                      <button type="submit" disabled={busy || !editing.name.trim()}
                        className="min-h-11 px-1 text-sm font-medium text-blue-700 disabled:opacity-50">Save Name</button>
                      <button type="button" disabled={busy} onClick={() => setEditing(null)}
                        className="min-h-11 px-1 text-sm text-gray-600 disabled:opacity-50">Cancel</button>
                    </form>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 break-words px-1 py-2 text-sm font-medium text-gray-900">{area.name}</span>
                      {!readOnly && (
                        <div className="flex shrink-0">
                          <button type="button" className={actionClass} disabled={busy || !!editing}
                            aria-label={`Rename ${area.name}`} title="Rename area"
                            onClick={() => setEditing({ id: area.id, name: area.name })}>
                            <Pencil aria-hidden="true" className="h-4 w-4" />
                          </button>
                          <button type="button" className={actionClass} disabled={busy || !!editing || index === 0}
                            aria-label={`Move ${area.name} up`} title="Move area up" onClick={() => moveArea(index, -1)}>
                            <ArrowUp aria-hidden="true" className="h-4 w-4" />
                          </button>
                          <button type="button" className={actionClass} disabled={busy || !!editing || index === areas.length - 1}
                            aria-label={`Move ${area.name} down`} title="Move area down" onClick={() => moveArea(index, 1)}>
                            <ArrowDown aria-hidden="true" className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

import { notify } from '../../lib/feedback';
import { useId, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { FileText, Eye, EyeOff } from 'lucide-react';
import ProposalEditorDialog from './ProposalEditorDialog';

interface AreaScopeEditorProps {
  roomId: string;
  roomName: string;
  currentDescription: string | null;
  currentShowScope: boolean;
  onClose: () => void;
  onSave: (description: string) => void;
}

export default function AreaScopeEditor({
  roomId,
  roomName,
  currentDescription,
  currentShowScope,
  onClose,
  onSave
}: AreaScopeEditorProps) {
  const [description, setDescription] = useState(currentDescription || '');
  const [showScope, setShowScope] = useState(currentShowScope);
  const [saving, setSaving] = useState(false);
  const descriptionId = useId();

  async function handleSave() {
    setSaving(true);
    try {
      const { error } = await supabase
        .from('proposal_rooms')
        .update({
          description,
          show_scope: showScope
        })
        .eq('id', roomId);

      if (error) throw error;
      onSave(description);
      onClose();
    } catch (error) {
      console.error('Error saving scope of work:', error);
      notify('Failed to save scope of work', { theme: 'violet', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <ProposalEditorDialog
      title="Scope of Work"
      subtitle={<p className="truncate text-sm text-gray-500" title={roomName}>{roomName}</p>}
      icon={<FileText className="size-6 shrink-0 text-blue-600" />}
      onClose={onClose}
      onSave={handleSave}
      saveLabel={saving ? 'Saving...' : 'Save Scope'}
      saveClassName="bg-blue-600 hover:bg-blue-700"
      saveDisabled={saving}
    >
      <label htmlFor={descriptionId} className="shrink-0 text-sm font-medium text-gray-700">
        Scope Description
      </label>
      <textarea
        id={descriptionId}
        value={description}
        onChange={e => setDescription(e.target.value)}
        placeholder="Describe the work to be performed in this area…"
        className="w-full h-44 sm:h-60 min-h-14 group-data-[compact=true]/proposal-editor:min-h-10 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent text-gray-900 resize-none"
      />
      <label className="shrink-0 flex min-h-11 items-center gap-2 px-3 py-1.5 bg-gray-50 rounded-lg border border-gray-200 text-sm text-gray-700 cursor-pointer">
        <input
          type="checkbox"
          checked={showScope}
          onChange={e => setShowScope(e.target.checked)}
          className="shrink-0 rounded border-gray-300 text-blue-600 focus:ring-2 focus:ring-blue-500"
        />
        {showScope ? (
          <Eye aria-hidden="true" className="size-4 shrink-0 text-blue-600 group-data-[compact=true]/proposal-editor:hidden" />
        ) : (
          <EyeOff aria-hidden="true" className="size-4 shrink-0 text-gray-400 group-data-[compact=true]/proposal-editor:hidden" />
        )}
        <span>Show on customer proposal</span>
      </label>
    </ProposalEditorDialog>
  );
}

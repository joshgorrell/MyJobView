import { useEffect, useId, useState } from 'react';
import { Trash2, Wrench } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import ProposalEditorDialog from './ProposalEditorDialog';

interface PhaseNotes {
  id: string;
  name: string;
  notes: string;
  originalNotes: string;
}

interface ItemTask {
  id: string;
  title: string;
  description: string | null;
}

interface TwoPhaseLaborEditorProps {
  lineItemId: string;
  itemDescription: string;
  itemModelNumber?: string | null;
  productId?: string | null;
  onClose: () => void;
  onSave: () => void;
}

export default function TwoPhaseLaborEditor({
  lineItemId, itemDescription, itemModelNumber, productId, onClose, onSave,
}: TwoPhaseLaborEditorProps) {
  const { profile } = useAuth();
  const textId = useId();
  const [phases, setPhases] = useState<PhaseNotes[]>([]);
  const [phaseId, setPhaseId] = useState('');
  const [generalNotes, setGeneralNotes] = useState('');
  const [tasks, setTasks] = useState<ItemTask[]>([]);
  const [defaultInstallTask, setDefaultInstallTask] = useState('');
  const [isTask, setIsTask] = useState(false);
  const [newTaskText, setNewTaskText] = useState<string>();
  const [editingTask, setEditingTask] = useState<ItemTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;

    async function loadData() {
      setLoading(true);
      setLoadFailed(false);
      setError('');
      try {
        const [phasesResult, tasksResult, productResult] = await Promise.all([
          supabase.from('proposal_line_item_labor_phases')
            .select('id, tech_notes, labor_phases:labor_phase_id (name)')
            .eq('line_item_id', lineItemId)
            .order('sort_order'),
          supabase.from('proposal_tasks')
            .select('id, title, description')
            .eq('line_item_id', lineItemId)
            .order('created_at'),
          productId
            ? supabase.from('products').select('default_install_task').eq('id', productId).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);
        if (phasesResult.error) throw phasesResult.error;
        if (tasksResult.error) throw tasksResult.error;

        const phaseNotes: PhaseNotes[] = (phasesResult.data || []).map(phase => ({
          id: phase.id,
          name: (phase.labor_phases as { name?: string } | null)?.name || 'Labor Phase',
          notes: phase.tech_notes || '',
          originalNotes: phase.tech_notes || '',
        }));
        let notes = '';
        if (!phaseNotes.length) {
          const result = await supabase.from('proposal_line_items')
            .select('task_notes').eq('id', lineItemId).maybeSingle();
          if (result.error) throw result.error;
          notes = result.data?.task_notes || '';
        }

        if (ignore) return;
        setPhases(phaseNotes);
        setPhaseId(phaseNotes[0]?.id || '');
        setGeneralNotes(notes);
        setTasks(tasksResult.data || []);
        setDefaultInstallTask(productResult.data?.default_install_task || '');
        setIsTask(false);
        setNewTaskText(undefined);
        setEditingTask(null);
      } catch (failure) {
        if (ignore) return;
        console.error('Error loading tech notes:', failure);
        setLoadFailed(true);
        setError('Could not load tech notes and tasks.');
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    void loadData();
    return () => { ignore = true; };
  }, [lineItemId, productId]);

  const activePhase = phases.find(phase => phase.id === phaseId);
  const noteText = activePhase?.notes ?? generalNotes;
  const taskText = editingTask
    ? editingTask.description || ''
    : newTaskText ?? (noteText.trim() ? noteText : defaultInstallTask);
  const busy = saving || deleting;

  function updateNote(value: string) {
    if (activePhase) {
      setPhases(previous => previous.map(phase => phase.id === phaseId ? { ...phase, notes: value } : phase));
    } else {
      setGeneralNotes(value);
    }
  }

  function updateText(value: string) {
    if (editingTask) {
      setEditingTask({ ...editingTask, description: value });
    } else if (isTask) {
      setNewTaskText(value);
    } else {
      updateNote(value);
    }
  }

  function changeTaskMode(checked: boolean) {
    if (!checked) {
      if (!editingTask && newTaskText !== undefined) updateNote(newTaskText);
      setNewTaskText(undefined);
      setEditingTask(null);
    }
    setIsTask(checked);
    setError('');
  }

  function selectExistingTask(taskId: string) {
    const task = tasks.find(entry => entry.id === taskId);
    setEditingTask(task || null);
    setIsTask(Boolean(task));
    setError('');
  }

  async function saveNotes() {
    if (!phases.length) {
      const { error } = await supabase.from('proposal_line_items')
        .update({ task_notes: generalNotes || null }).eq('id', lineItemId);
      if (error) throw error;
      return;
    }

    for (const phase of phases) {
      if (phase.notes === phase.originalNotes) continue;
      const { error } = await supabase.from('proposal_line_item_labor_phases')
        .update({ tech_notes: phase.notes || null }).eq('id', phase.id);
      if (error) throw error;
    }
  }

  async function saveTask() {
    const description = taskText.trim() || null;
    if (editingTask) {
      const { error } = await supabase.from('proposal_tasks')
        .update({ title: editingTask.title.trim(), description }).eq('id', editingTask.id);
      if (error) throw error;
      return;
    }

    const { data: item, error: itemError } = await supabase.from('proposal_line_items')
      .select('proposal_id').eq('id', lineItemId).maybeSingle();
    if (itemError || !item) throw itemError || new Error('Item not found');
    const { error } = await supabase.from('proposal_tasks').insert({
      title: taskText.trim().split(/\r?\n/, 1)[0].slice(0, 120),
      description,
      line_item_id: lineItemId,
      proposal_id: item.proposal_id,
      sort_order: tasks.length,
      organization_id: profile?.organization_id,
    });
    if (error) throw error;
  }

  async function handleSave() {
    setSaving(true);
    setError('');
    try {
      if (isTask) await saveTask();
      else await saveNotes();
      onSave();
      onClose();
    } catch (failure) {
      console.error('Error saving tech notes or task:', failure);
      setError(isTask ? 'Could not save task. Try again.' : 'Could not save tech notes. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTask(taskId: string) {
    setDeleting(true);
    setError('');
    try {
      const { error } = await supabase.from('proposal_tasks').delete().eq('id', taskId);
      if (error) throw error;
      setTasks(previous => previous.filter(task => task.id !== taskId));
      selectExistingTask('');
    } catch (failure) {
      console.error('Error deleting task:', failure);
      setError('Could not delete task. Try again.');
    } finally {
      setDeleting(false);
    }
  }

  const modelNumber = itemModelNumber?.trim();
  const label = isTask ? 'Task Details' : 'Technician Notes';
  const saveLabel = isTask ? (editingTask ? 'Save Task' : 'Create Task') : 'Save Notes';

  return (
    <ProposalEditorDialog
      title="Task & Tech Notes"
      subtitle={
        <div className="flex min-w-0 items-baseline gap-2 text-xs text-gray-500">
          {modelNumber && <span className="max-w-[55%] shrink-0 truncate font-semibold text-gray-700" title={modelNumber}>{modelNumber}</span>}
          <span className="min-w-0 truncate" title={itemDescription}>{itemDescription}</span>
        </div>
      }
      icon={<Wrench className="size-6 shrink-0 text-orange-600" />}
      onClose={onClose}
      onSave={handleSave}
      saveLabel={saving ? 'Saving...' : saveLabel}
      saveClassName="bg-orange-600 hover:bg-orange-700"
      saveDisabled={loading || loadFailed || busy || (isTask && (editingTask ? !editingTask.title.trim() : !taskText.trim()))}
    >
      {loading && <p role="status" className="text-sm text-gray-500">Loading notes and tasks…</p>}
      {error && <p role="alert" className="shrink-0 text-sm text-red-700">{error}</p>}
      {!loading && !loadFailed && (
        <>
          {((!isTask && phases.length > 1) || tasks.length > 0) && (
            <div className="flex shrink-0 items-center gap-2">
              {!isTask && phases.length > 1 && (
                <select aria-label="Labor phase" value={phaseId} onChange={e => setPhaseId(e.target.value)} disabled={busy}
                  className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-700">
                  {phases.map(phase => <option key={phase.id} value={phase.id}>{phase.name}</option>)}
                </select>
              )}
              {editingTask ? (
                <>
                  <input type="text" aria-label="Task title" value={editingTask.title} disabled={busy}
                    onChange={e => setEditingTask({ ...editingTask, title: e.target.value })}
                    className="min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-1 text-sm text-gray-900" />
                  <button type="button" aria-label="Delete task" disabled={busy} onClick={() => handleDeleteTask(editingTask.id)}
                    className="shrink-0 rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50">
                    <Trash2 className="size-4" />
                  </button>
                </>
              ) : tasks.length > 0 && (
                <select aria-label="Existing item tasks" value="" onChange={e => selectExistingTask(e.target.value)} disabled={busy}
                  className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-700">
                  <option value="">Existing tasks ({tasks.length})</option>
                  {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
              )}
            </div>
          )}
          <label htmlFor={textId} className="shrink-0 text-sm font-medium text-gray-700 group-data-[compact=true]/proposal-editor:sr-only">
            {label}
          </label>
          <textarea
            id={textId}
            value={isTask ? taskText : noteText}
            onChange={e => updateText(e.target.value)}
            disabled={busy}
            placeholder={isTask ? 'Describe the task…' : 'Enter instructions or requirements for this item…'}
            className="w-full h-36 sm:h-48 min-h-14 group-data-[compact=true]/proposal-editor:min-h-8 px-3 py-2 group-data-[compact=true]/proposal-editor:py-0.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-600 focus:border-transparent text-gray-900 resize-none"
          />
          <label className="shrink-0 flex min-h-11 group-data-[compact=true]/proposal-editor:min-h-9 items-center gap-2 px-3 py-1.5 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={isTask} disabled={busy} onChange={e => changeTaskMode(e.target.checked)}
              className="shrink-0 rounded border-gray-300 text-orange-600 focus:ring-2 focus:ring-orange-500" />
            This is a Task
          </label>
        </>
      )}
    </ProposalEditorDialog>
  );
}

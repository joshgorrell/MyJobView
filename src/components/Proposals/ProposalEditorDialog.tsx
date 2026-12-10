import { useEffect, useId, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ProposalEditorDialogProps {
  title: string;
  subtitle: ReactNode;
  icon: ReactNode;
  children: ReactNode;
  onClose: () => void;
  onSave: () => void;
  saveLabel: string;
  saveClassName: string;
  saveDisabled?: boolean;
}

export default function ProposalEditorDialog({
  title, subtitle, icon, children, onClose, onSave, saveLabel, saveClassName, saveDisabled,
}: ProposalEditorDialogProps) {
  const titleId = useId();
  const [viewport, setViewport] = useState<{ height: number; top: number }>();

  useEffect(() => {
    const visibleViewport = window.visualViewport;
    if (!visibleViewport) return;

    const updateViewport = () => setViewport({
      height: visibleViewport.height,
      top: visibleViewport.offsetTop,
    });
    updateViewport();
    visibleViewport.addEventListener('resize', updateViewport);
    visibleViewport.addEventListener('scroll', updateViewport);
    return () => {
      visibleViewport.removeEventListener('resize', updateViewport);
      visibleViewport.removeEventListener('scroll', updateViewport);
    };
  }, []);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" style={viewport}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-compact={viewport && viewport.height <= 300}
        className="group/proposal-editor bg-white rounded-lg shadow-2xl w-full max-w-2xl !max-h-full overflow-hidden flex flex-col"
      >
        <div className="px-3 py-2 sm:px-5 group-data-[compact=true]/proposal-editor:py-1 border-b border-gray-200 flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-3">
            {icon}
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold text-gray-900">{title}</h2>
              {subtitle}
            </div>
          </div>
          <button type="button" aria-label={`Close ${title}`} onClick={onClose} className="size-11 shrink-0 grid place-items-center hover:bg-gray-100 rounded-lg transition-colors">
            <X className="size-5 text-gray-400" />
          </button>
        </div>
        <div className="min-h-0 flex flex-col gap-2 px-3 py-2 sm:px-5 group-data-[compact=true]/proposal-editor:gap-1 group-data-[compact=true]/proposal-editor:py-1 overflow-y-auto">
          {children}
        </div>
        <div className="px-3 py-2 sm:px-5 group-data-[compact=true]/proposal-editor:py-1 border-t border-gray-200 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="min-h-11 px-2 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors font-medium">
            Cancel
          </button>
          <button type="button" onClick={onSave} disabled={saveDisabled} className={`min-h-11 px-2 py-2 text-white rounded-lg transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed ${saveClassName}`}>
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

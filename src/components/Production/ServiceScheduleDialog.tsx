import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { CalendarWorkspace } from '../Shared/Calendar/CalendarWorkspace';
import './serviceScheduling.css';

export function ServiceScheduleDialog({ title, onClose, saving, children }: {
  title: string;
  onClose: () => void;
  saving: boolean;
  children: ReactNode;
}) {
  return <div className="service-schedule-overlay">
    <div role="dialog" aria-modal="true" aria-label={title} className="service-schedule-dialog">
      <CalendarWorkspace className="service-schedule-workspace">
        <header className="service-schedule-header">
          <h2 className="text-lg sm:text-xl font-bold">{title}</h2>
          <button type="button" aria-label="Close" disabled={saving} onClick={onClose} className="p-2 text-secondary rounded-lg hover:bg-elevated"><X className="w-5 h-5" /></button>
        </header>
        {children}
      </CalendarWorkspace>
    </div>
  </div>;
}

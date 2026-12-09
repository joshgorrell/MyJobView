import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { nextRecurringInvoiceDate } from '../../lib/recurringInvoiceSchedule';
import { serviceKinds, serviceLabels } from './SecurityContractReviewFields';

export type MonitoringAccountNumbers = { primary: string; services: Record<string, string> };

export function SecurityActivationDates({ startDate, firstPaymentDate, calendarFirst = false, saving = false, accountNumbers, onChange, onEditing }: {
  startDate:string; firstPaymentDate:string; calendarFirst?:boolean; saving?:boolean; accountNumbers?: MonitoringAccountNumbers;
  onChange:(start:string,first:string,numbers?:MonitoringAccountNumbers)=>void; onEditing:(editing:boolean)=>void;
}) {
  const [editing,setEditing]=useState(false);
  const [draftStart,setDraftStart]=useState(startDate);
  const [draftFirst,setDraftFirst]=useState(firstPaymentDate);
  const [draftNumbers,setDraftNumbers]=useState<MonitoringAccountNumbers>({primary:'',services:{}});
  const calendarDate=calendarFirst ? nextRecurringInvoiceDate(editing ? draftStart : startDate,'monthly',1) : null;
  function close(){setEditing(false);onEditing(false);}
  return <section className="space-y-3 mb-4 text-gray-900">
    <p>{calendarFirst ? 'Record the date monitoring went live at the monitoring station.' : 'Set the service and payment dates after installation and setup.'}</p>
    <button type="button" disabled={saving} aria-label={calendarFirst ? (startDate ? 'Edit recorded activation' : 'Record system activation') : 'Edit activation dates'} onClick={()=>{setDraftStart(startDate);setDraftFirst(firstPaymentDate);setDraftNumbers(accountNumbers ?? {primary:'',services:{}});setEditing(true);onEditing(true);}} className="text-blue-700"><Pencil className="inline w-4 h-4 mr-1"/>{calendarFirst ? (startDate ? 'View or correct service start date' : 'Record system activation') : 'Edit activation dates'}</button>
    <label className="block">Monitoring starts<input aria-label="Monitoring starts" type="date" disabled={!editing} value={editing ? draftStart : startDate} onChange={e=>setDraftStart(e.target.value)} className="block w-full bg-white text-black border rounded p-2"/></label>
    <label className="block">{calendarFirst ? 'Recurring billing starts' : 'First payment scheduled'}<input aria-label={calendarFirst ? 'Recurring billing starts' : 'First payment scheduled'} type="date" disabled={!editing || calendarFirst} value={calendarFirst ? calendarDate ?? '' : editing ? draftFirst : firstPaymentDate} onChange={e=>setDraftFirst(e.target.value)} className="block w-full bg-white text-black border rounded p-2"/></label>
    <p className="text-sm">Allow at least 10 days for the payment notice. A delayed notice delays the debit.</p>
    {calendarFirst && editing && (
      <div className="space-y-3">
        <label className="block text-sm">
          Monitoring Account Number
          <input type="text" maxLength={100} value={draftNumbers.primary}
            onChange={event => setDraftNumbers({ ...draftNumbers, primary: event.target.value })}
            className="mt-1 block w-full rounded border p-2" />
        </label>
        <details>
          <summary className="cursor-pointer text-sm font-medium">Additional Service Account Numbers</summary>
          <div className="mt-2 space-y-2">
            {serviceKinds.map(service => (
              <label key={service} className="block text-sm">
                {serviceLabels[service]}
                <input type="text" maxLength={100} value={draftNumbers.services[service] ?? ''}
                  onChange={event => setDraftNumbers({ ...draftNumbers, services: { ...draftNumbers.services, [service]: event.target.value } })}
                  className="mt-1 block w-full rounded border p-2" />
              </label>
            ))}
          </div>
        </details>
      </div>
    )}
    {editing && <div className="flex gap-2"><button type="button" disabled={!draftStart || (!calendarFirst && !draftFirst)} onClick={()=>{onChange(draftStart,draftFirst,calendarFirst ? { ...draftNumbers, services: Object.fromEntries(Object.entries(draftNumbers.services).filter(([service]) => serviceKinds.includes(service))) } : undefined);close();}} className="bg-blue-700 text-white border rounded p-2 disabled:opacity-50">{calendarFirst ? 'Mark Activated and Draft Invoice' : 'Save activation dates'}</button><button type="button" onClick={close} className="border rounded p-2">Cancel</button></div>}
  </section>;
}

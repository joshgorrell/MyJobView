import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

import { MjvPayAccounting } from './MjvPayAccounting';

type Counts = Record<string, number>;
interface Health { active_authorizations:number; payment_attempts_needing_review:number; expiration:Counts; failures:Counts; card_updates:Counts }
export function MjvPayHealth({organizationId}:{organizationId:string}) {
 const [health,setHealth]=useState<Health|null>(null);
 const [disputes,setDisputes]=useState<number|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const load=useCallback(async(signal:AbortSignal)=>{
   setBusy(true);setError(false);
   try {
     const {data,error}=await supabase.functions.invoke('mjv-pay-connect-status?action=health',{body:{}});
     if(signal.aborted)return;
     if(error||!data)throw Error('Health unavailable');
     setHealth(data);
     const activity=await supabase.functions.invoke('mjv-pay-connect-status?action=dispute_activity',{body:{}});
     if(!signal.aborted)setDisputes(activity.error?null:activity.data?.affected_payments??null);
   }catch{if(!signal.aborted){setError(true);setHealth(null);}}
   finally{if(!signal.aborted)setBusy(false);}
 },[organizationId]);
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load,refresh]);
 const rows=health?[['Expiration reminders',health.expiration],['Payment failures',health.failures],['Card updates',health.card_updates]] as const:[];
 return <section aria-label="Payment health" className="border-t border-gray-200 pt-4">
  <details>
   <summary className="cursor-pointer font-semibold text-gray-900">Payment health</summary>
   <div className="mt-3 space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <p className="text-xs text-gray-500">Sandbox activity only</p>
     <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)} className="rounded-lg border px-3 py-2 text-sm">Refresh health</button>
   </div>
   {busy&&<p role="status" className="text-sm text-gray-500">Loading payment health…</p>}
   {error&&<p role="alert" className="text-sm text-red-700">Payment health unavailable. Refresh to try again.</p>}
   {health&&<><div className="grid grid-cols-2 gap-2">
     <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-600">Active authorizations</p><p className="text-xl font-semibold">{health.active_authorizations}</p></div>
     <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-600">Payments needing review</p><p className="text-xl font-semibold">{health.payment_attempts_needing_review}</p></div>
   </div><div className="rounded-lg border p-3 text-sm"><p className="font-medium">Dispute activity (last 30 days): {disputes===null?'Unavailable':disputes}</p><p className="text-xs text-gray-600">Includes closed disputes and ACH returns; not an open-case count. Review and respond in <a href="https://dashboard.stripe.com/" target="_blank" rel="noopener noreferrer" className="underline">Stripe Dashboard</a>.</p></div><div className="space-y-2">{rows.map(([label,counts])=><div key={label} className="rounded-lg border p-3"><p className="text-sm font-medium">{label}</p><dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">{[['Accepted',counts.accepted??0],['Pending',counts.pending??0],['Reserved',counts.reserved??0],['Review',counts.review_required??0]].map(([name,count])=><div key={name}><dt className="text-gray-600">{name}</dt><dd className="font-semibold">{count}</dd></div>)}</dl></div>)}</div><p className="text-xs text-gray-500">Accepted means the email provider accepted the request, not confirmed inbox delivery. Reserved or review items must be reconciled before retrying.</p></>}
   <MjvPayAccounting key={organizationId} organizationId={organizationId}/>
   </div>
  </details>
 </section>;
}

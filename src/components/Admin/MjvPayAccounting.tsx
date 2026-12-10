import {useEffect,useState} from 'react';
import {formatCurrency} from '../../lib/utils';
import {supabase} from '../../lib/supabase';
type Counts={confirmed:number;review_required:number;reserved:number};
type Item={payment_id:string;state:string;created_at:string;can_find:boolean;checked_at:string|null;payment_date:string|null;amount:number|null;invoice_number:string|null};
export function MjvPayAccounting({organizationId}:{organizationId:string}){
 const [counts,setCounts]=useState<Counts|null>(null);
 const [items,setItems]=useState<Item[]>([]);
 const [refresh,setRefresh]=useState(0);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [selected,setSelected]=useState('');
 const [qboId,setQboId]=useState('');
 useEffect(()=>{let active=true;setCounts(null);setItems([]);setSelected('');setQboId('');
 void(async()=>{try{
 const result=await supabase.functions.invoke('quickbooks-sync-payments',{body:{action:'mjv_pay_export_status'}});
 if(!active||result.error||!result.data?.status)return;
 setCounts(result.data.status);
 const review=await supabase.functions.invoke('quickbooks-sync-payments',{body:{action:'mjv_pay_export_review'}});
 if(active&&!review.error)setItems(review.data?.items??[]);
 }catch{/* unavailable when accounting is not enabled */}})();
 return()=>{active=false;};},[organizationId,refresh]);
 const selectedItem=items.find(item=>item.payment_id===selected);
 async function run(action:'export_mjv_pay_batch'|'mjv_pay_export_find'|'mjv_pay_export_recover'){
 setBusy(true);setMessage('');
 try{const result=await supabase.functions.invoke('quickbooks-sync-payments',{body:{action,localPaymentId:selected,qboPaymentId:qboId}});
 if(result.error)throw Error('Accounting action failed');
 if(action==='export_mjv_pay_batch'){
   setMessage('Export batch finished. Review any unresolved items.');
 }else if(result.data?.status==='confirmed'){
   setMessage('Existing QuickBooks payment linked.');
 }else{
   setMessage('QuickBooks did not return one verified match. Check the payment in QuickBooks and enter its ID.');
   return;
 }
 setRefresh(n=>n+1);
 }catch{setMessage('Unable to complete accounting action. Verify the existing QuickBooks payment before retrying.');}
 finally{setBusy(false);}
 }
 if(!counts)return null;
 return <section className="space-y-3 border-t pt-4" aria-label="QuickBooks accounting">
 <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">QuickBooks accounting</h3><p className="text-xs text-gray-500">Sandbox bookkeeping only</p></div><div className="flex gap-2"><button disabled={busy} onClick={()=>setRefresh(n=>n+1)} className="rounded-lg border px-3 py-2 text-sm">Refresh</button><button disabled={busy} onClick={()=>void run('export_mjv_pay_batch')} className="rounded-lg border px-3 py-2 text-sm">Sync payments</button></div></div>
 <dl className="grid grid-cols-3 gap-2">{[['Confirmed',counts.confirmed],['Pending',counts.reserved],['Review',counts.review_required]].map(([label,value])=><div key={label} className="rounded-lg bg-gray-50 p-2"><dt className="text-xs">{label}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
 {items.length>0&&(
   <div className="space-y-2 rounded-lg border p-3">
     <h4 className="text-sm font-medium">Review unresolved payments</h4>
     <label className="block text-xs">Invoice payment
       <select value={selected} onChange={e=>{setSelected(e.target.value);setQboId('');setMessage('');}}
         className="block w-full rounded border p-2 text-sm">
         <option value="">Select payment</option>
         {items.map(item=>(
           <option key={item.payment_id} value={item.payment_id}>
             {item.invoice_number ? 'Invoice '+item.invoice_number : 'Receipt '+item.payment_id.slice(0,8)}
             {item.amount!=null ? ' · '+formatCurrency(Number(item.amount)) : ''} · {item.payment_date || item.created_at.slice(0,10)}
           </option>
         ))}
       </select>
     </label>
     {selectedItem?.can_find&&(
       <button disabled={busy} onClick={()=>void run('mjv_pay_export_find')} className="rounded-lg border px-3 py-2 text-sm">
         Find and link QuickBooks payment
       </button>
     )}
     {selectedItem&&(
       <div className="flex flex-wrap items-end gap-2">
         <label className="block text-xs">QuickBooks payment ID
           <input value={qboId} onChange={e=>setQboId(e.target.value)}
             className="block w-full rounded border p-2 text-sm" inputMode="numeric"/>
         </label>
         <button disabled={busy||!/^\d+$/.test(qboId)} onClick={()=>void run('mjv_pay_export_recover')}
           className="rounded-lg border px-3 py-2 text-sm">Verify by ID</button>
       </div>
     )}
     {selectedItem?.checked_at&&<p className="text-xs text-gray-500">Last checked {new Date(selectedItem.checked_at).toLocaleString()}</p>}
   </div>
 )}
 {message&&<p role="status" className="text-sm">{message}</p>}
 </section>;
}

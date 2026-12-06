import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
type Counts={confirmed:number;review_required:number;reserved:number;preflight_review?:number};
type Item={payment_id:string;state:string;created_at:string};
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
 async function run(action:string){
 setBusy(true);setMessage('');
 try{const result=await supabase.functions.invoke('quickbooks-sync-payments',{body:{action,localPaymentId:selected,qboPaymentId:qboId}});
 if(result.error)throw Error('Accounting action failed');
 setMessage(action==='mjv_pay_export_recover'?'Existing accounting payment confirmed.':'Export batch finished. Review any unresolved items.');
 setRefresh(n=>n+1);
 }catch{setMessage('Unable to complete accounting action. Verify the existing QuickBooks payment before retrying.');}
 finally{setBusy(false);}
 }
 if(!counts)return null;
 return <section className="space-y-3 border-t pt-4" aria-label="QuickBooks accounting">
 <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">QuickBooks accounting</h3><p className="text-xs text-gray-500">Sandbox bookkeeping only</p></div><div className="flex gap-2"><button disabled={busy} onClick={()=>setRefresh(n=>n+1)} className="rounded-lg border px-3 py-2 text-sm">Refresh</button><button disabled={busy} onClick={()=>void run('export_mjv_pay_batch')} className="rounded-lg border px-3 py-2 text-sm">Sync payments</button></div></div>
 <dl className="grid grid-cols-3 gap-2">{[['Confirmed',counts.confirmed],['Pending',counts.reserved],['Review',counts.review_required]].map(([label,value])=><div key={label} className="rounded-lg bg-gray-50 p-2"><dt className="text-xs">{label}</dt><dd className="font-semibold">{value}</dd></div>)}</dl>
 {(counts.preflight_review??0)>0&&<p role="status" className="rounded-lg border p-3 text-sm">{counts.preflight_review} payment(s) need accounting mapping or connection review. Check QuickBooks customer and invoice mappings before syncing again.</p>}
 {items.length>0&&<div className="space-y-2 rounded-lg border p-3"><p className="text-sm font-medium">Verify existing QuickBooks payment</p><p className="text-xs text-gray-600">This links an existing accounting record. It does not create another payment.</p><label className="block text-xs">MJV receipt<select value={selected} onChange={e=>setSelected(e.target.value)} className="block w-full rounded border p-2 text-sm"><option value="">Select receipt</option>{items.map(i=><option key={i.payment_id} value={i.payment_id}>{i.payment_id.slice(0,8)} · {i.state} · {i.created_at.slice(0,10)}</option>)}</select></label><label className="block text-xs">QuickBooks payment ID<input value={qboId} onChange={e=>setQboId(e.target.value)} className="block w-full rounded border p-2 text-sm" inputMode="numeric"/></label><button disabled={busy||!selected||!/^\d+$/.test(qboId)} onClick={()=>void run('mjv_pay_export_recover')} className="rounded-lg border px-3 py-2 text-sm">Verify and link</button></div>}
 {message&&<p role="status" className="text-sm">{message}</p>}
 </section>;
}

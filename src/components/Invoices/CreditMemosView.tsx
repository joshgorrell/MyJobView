import {CreditAdvanceCheckout} from './CreditAdvanceCheckout';
import {useEffect,useState} from 'react';
import {creditMemoDocument} from './creditMemoDocument.mjs';
import {supabase} from '../../lib/supabase';
import {formatCurrency} from '../../lib/utils';
import InlineProductSearch from '../Proposals/InlineProductSearch';
import {ContactSearchSelect} from '../Shared/ContactSearchSelect';
type Line={id:string;description:string;quantity:number;unit_price:number;item_type:string;product_id?:string;is_taxable:boolean;model?:string;source_line_id?:string};
type Draft={status?:string;id?:string;revision?:number;memo_number?:number;contact_id:string;original_invoice_id:string;memo_date:string;kind:string;disposition:string;notes:string;lines:Line[];subtotal?:number;tax_amount?:number|null;tax_review_required?:boolean};
const line=(type='material'):Line=>({id:crypto.randomUUID(),description:type==='advance'?'Advance payment':'',quantity:1,unit_price:0,item_type:type,is_taxable:type==='material'});
const fresh=(contact=''):Draft=>({contact_id:contact,original_invoice_id:'',memo_date:new Date().toISOString().slice(0,10),kind:'adjustment',disposition:'account',notes:'',lines:[line()]});
const field='w-full min-w-0 rounded-lg border border-strong bg-surface text-primary px-3 py-2 text-sm';
export function CreditMemosView({organizationId,contactId}:{organizationId:string;contactId?:string}){
 const [rows,setRows]=useState<Draft[]>([]),[draft,setDraft]=useState<Draft|null>(null),[contacts,setContacts]=useState<{id:string;label:string}[]>([]),[invoices,setInvoices]=useState<{id:string;invoice_number:string}[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [activity,setActivity]=useState<{status:string;balance_cents:number;refund_available_cents:number;checkout:null|{method:string;bound:boolean};reversals:{id:string;kind:string;principal_cents:number;posted:boolean}[]}|null>(null);
 const [accountingStatus,setAccountingStatus]=useState('');
 const [confirmCancel,setConfirmCancel]=useState<string|null>(null);
 const [selected,setSelected]=useState<Draft|null>(null);
 const [electronic,setElectronic]=useState<'card'|'ach'|null>(null);
 const [financial,setFinancial]=useState<'issue'|'receive'|'apply'|'reverse'|'refund'|null>(null);
 const [method,setMethod]=useState('cash'),[reference,setReference]=useState(''),[receivedDate,setReceivedDate]=useState(new Date().toISOString().slice(0,10)),[amount,setAmount]=useState(''),[invoice,setInvoice]=useState(''),[request,setRequest]=useState(''),[application,setApplication]=useState('');
 const [eligible,setEligible]=useState<{id:string;invoice_number:string;amount_due:number}[]>([]),[applications,setApplications]=useState<{application_id:string;invoice_id:string;invoice_number?:string;amount_cents:number;reversed:boolean;quickbooks_state?:string;reversal_state?:string}[]>([]);
 const [refresh,setRefresh]=useState(0);
 const [memoList,setMemoList]=useState<{
   organizationId:string;
   contactId?:string;
   refresh:number;
   status:'loaded'|'unavailable'|'failed';
 }|null>(null);
 const listStatus=memoList?.organizationId===organizationId&&memoList.contactId===contactId&&memoList.refresh===refresh
   ?memoList.status
   :'loading';
 useEffect(()=>{let active=true;setFinancial(null);setEligible([]);setApplications([]);if(selected){void supabase.from('invoices').select('id,invoice_number,amount_due').eq('organization_id',organizationId).eq('contact_id',selected.contact_id).in('status',['sent','submitted','partial','overdue']).gt('amount_due',0).then(({data})=>{if(active)setEligible(data??[])});void supabase.rpc('read_customer_credit_applications',{p_contact:selected.contact_id}).then(({data})=>{if(active)setApplications(data??[])})}return()=>{active=false};},[selected?.id,organizationId,refresh]);
 useEffect(()=>{
   let active=true;
   const scope={organizationId,contactId,refresh};
   async function loadMemos(){
     try {
       let query=supabase.from('credit_memos').select('*').eq('organization_id',organizationId).order('updated_at',{ascending:false});
       if(contactId)query=query.eq('contact_id',contactId);
       const {data,error}=await query;
       if(!active)return;
       if(error){
         const unavailable=error.code==='PGRST205'||error.code==='42P01';
         setMemoList({...scope,status:unavailable?'unavailable':'failed'});
         return;
       }
       setRows(data??[]);
       setMemoList({...scope,status:'loaded'});
     } catch {
       if(active)setMemoList({...scope,status:'failed'});
     }
   }
   void loadMemos();
   return()=>{active=false};
 },[organizationId,contactId,refresh]);
 useEffect(()=>{let active=true;setActivity(null);if(selected?.id)void supabase.rpc('read_credit_memo_activity',{p_memo:selected.id}).then(({data,error})=>{if(active){if(error)setError('Unable to load credit activity');else setActivity(data);}});return()=>{active=false};},[selected?.id,refresh]);
 const customer=draft?.contact_id;
 useEffect(()=>{let active=true;setInvoices([]);if(customer){void supabase.from('invoices').select('id,invoice_number').eq('organization_id',organizationId).eq('contact_id',customer).order('invoice_date',{ascending:false}).then(({data})=>{if(active)setInvoices(data??[])});void supabase.from('contacts').select('id,full_name').eq('organization_id',organizationId).eq('id',customer).maybeSingle().then(({data})=>{if(active&&data)setContacts(old=>old.some(c=>c.id===data.id)?old:[...old,{id:data.id,label:data.full_name||data.id}])});}return()=>{active=false};},[customer,organizationId]);
 async function search(q:string){const {data}=await supabase.from('contacts').select('id,full_name').eq('organization_id',organizationId).ilike('full_name','%'+q+'%').limit(50);setContacts(old=>[...old.filter(c=>c.id===customer),...(data??[]).filter(c=>c.id!==customer).map(c=>({id:c.id,label:c.full_name||c.id}))]);}
 async function printDraft(row:Draft){
 const popup=window.open('','_blank');if(!popup){setError('Allow pop-ups to print a credit memo.');return;}
 popup.opener=null;try{const [customer,company,invoice]=await Promise.all([supabase.from('contacts').select('full_name').eq('organization_id',organizationId).eq('id',row.contact_id).single(),supabase.from('company_settings').select('company_name,company_email,company_logo_url').eq('organization_id',organizationId).maybeSingle(),row.original_invoice_id?supabase.from('invoices').select('invoice_number').eq('organization_id',organizationId).eq('contact_id',row.contact_id).eq('id',row.original_invoice_id).single():Promise.resolve({data:null,error:null})]);if(customer.error||company.error||invoice.error||!customer.data||!company.data)throw Error('Document data unavailable');popup.document.open();popup.document.write(creditMemoDocument(row,customer.data.full_name,company.data,invoice.data?.invoice_number));popup.document.close();}catch{popup.close();setError('Unable to prepare credit memo document.');}
 }
 async function submitFinancial(){
 if(!selected?.id||!financial||busy)return;
 setBusy(true);setError('');
 try{
   if(financial==='reverse'&&applications.find(a=>a.application_id===application)?.quickbooks_state){
     const {data,error}=await supabase.functions.invoke('credit-qbo-export',{body:{action:'reverse',applicationId:application,reason:reference}});
     if(error||data?.status!=='confirmed')throw Error('QuickBooks reversal requires review');
   }else{
     const id=financial==='apply'?invoice:financial==='reverse'?application:selected.id;
     const {data,error}=await supabase.functions.invoke('credit-finance-action',{body:{action:financial,id,revision:selected.revision,method,date:receivedDate,reference,cents:Math.round(Number(amount)*100),request}});
     if(error)throw error;
     if(financial==='refund'&&data?.status!=='confirmed'){
       setAccountingStatus(data?.status==='pending'?'Refund submitted and awaiting settlement.':'Refund requires Finance review.');
     }
   }
   setFinancial(null);
   if(financial!=='refund')setSelected(null);
 }catch{
   setError('Financial action unavailable or requires review.');
 }finally{
   setRefresh(n=>n+1);
   setBusy(false);
 }
 }
 function startFinancial(action:'issue'|'receive'|'apply'|'reverse'|'refund'){
   setFinancial(action);setReference('');setAmount('');setInvoice('');setApplication('');setRequest(crypto.randomUUID());
 }
 async function syncCreditAccounting(target:{memoId:string}|{applicationId:string}){
 if(busy)return;
 setBusy(true);setError('');setAccountingStatus('');
 try{
 const {data,error}=await supabase.functions.invoke('credit-qbo-export',{body:target});
 if(error)throw error;
 setAccountingStatus(data?.status==='confirmed'?'QuickBooks sync confirmed.':'QuickBooks sync requires Finance review.');
 }catch{setError('Unable to confirm QuickBooks sync. Check the sandbox connection and credit activity.');}finally{setBusy(false);}
 }
 async function checkoutAction(action:'recover'|'cancel'){
 if(!selected?.id||busy)return;
 if(action==='cancel'&&confirmCancel!==selected.id){setConfirmCancel(selected.id);return;}
 setConfirmCancel(null);
 setBusy(true);setError('');
 try{const {data,error}=await supabase.functions.invoke('mjv-pay-credit-checkout',{body:{memoId:selected.id,revision:selected.revision,action}});if(error)throw error;setError(data?.state==='review_required'?'Payment requires Finance review. No new charge was created.':data?.state==='processing'?'Payment is still processing.':'');setRefresh(n=>n+1);}catch{setError('Payment action unavailable or requires review.');}finally{setBusy(false);}
 }
 function patch(p:Partial<Draft>){setDraft(d=>d?{...d,...p}:d)}
 function edit(id:string,p:Partial<Line>){setDraft(d=>d?{...d,lines:d.lines.map(l=>l.id===id?{...l,...p}:l)}:d)}
 async function save(){if(!draft||busy)return;setBusy(true);setError('');try{const {error}=await supabase.rpc('save_credit_memo_draft',{p_id:draft.id??null,p_revision:draft.revision??null,p_document:draft});if(error)throw error;setDraft(null);setRefresh(n=>n+1);}catch{setError('Unable to save draft. Check customer, line amounts and whether another user edited it.');}finally{setBusy(false)}}
 async function importItems(){if(!draft?.original_invoice_id)return;const id=draft.original_invoice_id;const {data,error}=await supabase.from('invoice_line_items').select('id,product_id,description,quantity,unit_price,is_taxable,item_type').eq('invoice_id',id);if(error){setError('Unable to import invoice items');return;}setDraft(d=>d?.original_invoice_id===id?{...d,lines:(data??[]).map(i=>({...line(i.item_type==='labor'?'labor':'material'),source_line_id:i.id,description:i.description,quantity:Number(i.quantity),unit_price:Number(i.unit_price),product_id:i.product_id??undefined,is_taxable:i.is_taxable!==false}))}:d);}
 const total=draft?.lines.reduce((sum,l)=>sum+Math.round(l.quantity*l.unit_price*100)/100,0)??0;
 return <section className="space-y-4 min-w-0"><div className="flex justify-between items-center"><div><h2 className="text-xl font-bold text-primary">Credit Memos</h2><p className="text-sm text-muted">Manage customer credits, advance payments and payment activity.</p></div><button disabled={listStatus!=='loaded'} className="rounded-lg bg-blue-600 text-white px-4 py-2 disabled:opacity-50" onClick={()=>{setError('');setSelected(null);setDraft(fresh(contactId))}}>New Credit Memo</button></div>
 {!draft&&listStatus==='loading'&&<p role="status" className="text-sm text-muted">Loading credit memos…</p>}
 {!draft&&(listStatus==='unavailable'||listStatus==='failed')&&<div className="flex flex-wrap items-center gap-3 rounded-lg border border-subtle p-4">
   <p role="alert" className="text-sm text-red-600">{listStatus==='unavailable'?'Credit Memos is unavailable because its database setup is incomplete.':'Unable to load credit memos.'}</p>
   <button type="button" className="rounded-lg border border-subtle px-3 py-2 text-sm" onClick={()=>setRefresh(n=>n+1)}>Retry</button>
 </div>}
 {error&&<p role="alert" className="text-red-600 text-sm">{error}</p>}
 {selected&&!draft&&<div className="border border-subtle rounded-xl p-4 space-y-3"><div className="flex justify-between"><h3 className="font-semibold">CM-{selected.memo_number} · Activity</h3><button onClick={()=>{setElectronic(null);setConfirmCancel(null);setSelected(null)}}>Close</button></div>{activity?<><p>Available customer credit: {formatCurrency(Number(activity.balance_cents)/100)}</p><p>Status: {activity.status}</p>{activity.checkout&&activity.status==='draft'&&<div className="flex flex-wrap gap-2 items-center"><span>Pending {activity.checkout.method.toUpperCase()} checkout</span><button disabled={busy} className="border rounded px-3 py-2" onClick={()=>void checkoutAction('recover')}>Recover payment</button><button disabled={busy||!activity.checkout.bound} className="border rounded px-3 py-2" onClick={()=>void checkoutAction('cancel')}>Cancel checkout</button>{confirmCancel===selected.id&&<div role="alert" className="w-full rounded-lg border border-subtle bg-surface p-3 space-y-2"><p>Cancel this pending payment? The draft is released only after the processor confirms cancellation.</p><div className="flex gap-2"><button className="border rounded px-3 py-2" onClick={()=>setConfirmCancel(null)}>Keep payment</button><button disabled={busy} className="bg-red-600 text-white rounded px-3 py-2" onClick={()=>void checkoutAction('cancel')}>Confirm cancellation</button></div></div>}</div>}{selected.kind==='advance'&&activity.status==='draft'&&!selected.tax_review_required&&selected.disposition==='account'&&!electronic&&<div className="flex flex-wrap gap-2">{(!activity.checkout||activity.checkout.method==='card')&&<button className="border rounded px-3 py-2" onClick={()=>setElectronic('card')}>Receive card payment</button>}{(!activity.checkout||activity.checkout.method==='ach')&&<button className="border rounded px-3 py-2" onClick={()=>setElectronic('ach')}>Receive ACH payment</button>}</div>}
 {electronic&&selected.id&&selected.revision&&<CreditAdvanceCheckout key={selected.id+electronic} memoId={selected.id} revision={selected.revision} method={electronic} onClose={()=>{setElectronic(null);setRefresh(n=>n+1)}} onComplete={()=>{setElectronic(null);setError('Payment submitted. Credit will appear after verified settlement.');setRefresh(n=>n+1)}}/>}
 {activity.status==='draft'&&!activity.checkout&&!selected.tax_review_required&&selected.disposition==='account'&&<div className="flex gap-2">{selected.kind==='adjustment'&&<button className="border rounded px-3 py-2" onClick={()=>startFinancial('issue')}>Issue credit</button>}{selected.kind==='advance'&&<button className="border rounded px-3 py-2" onClick={()=>startFinancial('receive')}>Receive cash / check</button>}</div>}
 {activity.status==='issued'&&<div className="flex flex-wrap gap-2">{selected.kind==='advance'&&activity.refund_available_cents>0&&<button disabled={busy} className="border rounded px-3 py-2" onClick={()=>startFinancial('refund')}>Refund advance</button>}{selected.id&&<button disabled={busy} className="border rounded px-3 py-2" onClick={()=>void syncCreditAccounting({memoId:selected.id!})}>Sync memo to QuickBooks sandbox</button>}<button disabled={activity.balance_cents<=0||!eligible.length} className="border rounded px-3 py-2" onClick={()=>startFinancial('apply')}>Apply customer credit</button><button disabled={!applications.some(a=>!a.reversed)} className="border rounded px-3 py-2" onClick={()=>startFinancial('reverse')}>Reverse application</button></div>}
 {activity.status==='issued'&&applications.some(a=>!a.reversed)&&<ul className="space-y-2">{applications.filter(a=>!a.reversed).map(a=><li key={a.application_id} className="flex flex-wrap items-center gap-2"><span>{formatCurrency(a.amount_cents/100)} applied · {a.invoice_number||a.invoice_id}{a.reversal_state==='review_required'||a.reversal_state==='reserved'?' · Reversal requires Finance review':''}</span><button disabled={busy} className="border rounded px-3 py-2" onClick={()=>void syncCreditAccounting({applicationId:a.application_id})}>Sync application to QuickBooks sandbox</button></li>)}</ul>}
 {accountingStatus&&<p role="status">{accountingStatus}</p>}
 {financial&&<div className="border rounded-lg p-3 space-y-3"><h4 className="font-semibold">{financial==='issue'?'Confirm credit issuance':financial==='receive'?'Record received payment':financial==='apply'?'Apply credit to invoice':financial==='refund'?'Refund original advance payment':'Reverse credit application'}</h4>
 {financial==='receive'&&<><label>Method<select className={field} value={method} onChange={e=>setMethod(e.target.value)}><option value="cash">Cash</option><option value="check">Check</option></select></label><label>Received date<input className={field} type="date" value={receivedDate} onChange={e=>setReceivedDate(e.target.value)}/></label><label>Reference<input className={field} value={reference} onChange={e=>setReference(e.target.value)}/></label></>}
 {financial==='apply'&&<><label>Invoice<select className={field} value={invoice} onChange={e=>{const id=e.target.value;setInvoice(id);const due=eligible.find(i=>i.id===id)?.amount_due;setAmount(due&&activity.balance_cents>0?(Math.min(Math.round(due*100),activity.balance_cents)/100).toFixed(2):'')}}><option value="">Select invoice</option>{eligible.map(i=><option key={i.id} value={i.id}>{i.invoice_number} · {formatCurrency(i.amount_due)} due</option>)}</select></label><label>Amount<input className={field} type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label></>}
 {financial==='refund'&&<label>Refund amount up to {formatCurrency(activity.refund_available_cents/100)}<input className={field} type="number" min="0.01" max={activity.refund_available_cents/100} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
 {financial==='reverse'&&<><label>Application<select className={field} value={application} onChange={e=>setApplication(e.target.value)}><option value="">Select application</option>{applications.filter(a=>!a.reversed).map(a=><option key={a.application_id} value={a.application_id}>{formatCurrency(a.amount_cents/100)} · {a.invoice_number||a.invoice_id}</option>)}</select></label><label>Reason<input className={field} value={reference} onChange={e=>setReference(e.target.value)}/></label></>}
 <p className="text-xs text-muted">Financial posting is currently sandbox-only.</p><div className="flex gap-2"><button disabled={busy} className="border rounded px-3 py-2" onClick={()=>setFinancial(null)}>Cancel</button><button disabled={busy||(financial==='receive'&&method==='check'&&!reference.trim())||(financial==='apply'&&(!invoice||Number(amount)<=0||Math.round(Number(amount)*100)>Math.min(activity.balance_cents,Math.round((eligible.find(i=>i.id===invoice)?.amount_due??0)*100))))||(financial==='refund'&&(!Number.isFinite(Number(amount))||Math.round(Number(amount)*100)<=0||Math.round(Number(amount)*100)>activity.refund_available_cents))||(financial==='reverse'&&(!application||!reference.trim()))} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50" onClick={()=>void submitFinancial()}>Confirm</button></div></div>}
 {activity.reversals.map(v=><p key={v.id} className={v.posted?'text-muted':'text-red-600'}>{v.kind==='ach_return'?'ACH return':'Refund'} · {formatCurrency(v.principal_cents/100)} · {v.posted?'Posted':'Finance review required'}</p>)}{activity.status==='draft'&&!activity.checkout&&<button className="border rounded px-3 py-2" onClick={()=>{setDraft({...selected,original_invoice_id:selected.original_invoice_id??''});setSelected(null)}}>Edit draft</button>}</>:<p className="text-muted">Loading activity…</p>}</div>}
 {!draft?listStatus==='loaded'&&<div className="divide-y border border-subtle rounded-lg">{rows.length===0&&<p className="p-4 text-muted">No credit memos.</p>}{rows.map(r=><div key={r.id} className="flex items-center gap-2 p-3"><button className="flex-1 flex flex-wrap justify-between gap-2 text-left" onClick={()=>{setElectronic(null);setConfirmCancel(null);setSelected(r);setError('');setAccountingStatus('')}}><span>CM-{r.memo_number} · {r.memo_date}</span><span>{formatCurrency((Number(r.subtotal)||0)+(r.tax_review_required?0:Number(r.tax_amount)||0))} · {r.status==='issued'?'Issued':'Draft'} {r.tax_review_required?'· Subtotal only — tax review':''}</span></button><button className="border rounded px-3 py-2 text-sm" onClick={()=>void printDraft(r)}>Print / PDF</button></div>)}</div>:<div className="bg-canvas border border-subtle rounded-xl p-3 sm:p-5 space-y-4">
 <h3 className="font-semibold">{draft.id?'Edit':'New'} Credit Memo</h3>
 <div className="grid sm:grid-cols-2 gap-3"><label>Customer<ContactSearchSelect contacts={contacts} value={draft.contact_id} onChange={v=>patch({contact_id:v,original_invoice_id:'',lines:[line(draft.kind==='advance'?'advance':'material')]})} onSearch={search} placeholder="Search customers..." required disabled={!!contactId}/></label><label>Credit date<input className={field} type="date" value={draft.memo_date} onChange={e=>patch({memo_date:e.target.value})}/></label><label>Type<select className={field} value={draft.kind} onChange={e=>patch({kind:e.target.value,lines:[line(e.target.value==='advance'?'advance':'material')],disposition:e.target.value==='refund'?'refund':'account',original_invoice_id:''})}><option value="adjustment">Product / service credit</option><option value="advance">Advance payment</option><option value="refund">Refund</option></select></label><label>Original invoice<select className={field} disabled={draft.kind==='advance'} value={draft.original_invoice_id} onChange={e=>patch({original_invoice_id:e.target.value,lines:draft.lines.filter(l=>!l.source_line_id)})}><option value="">None</option>{invoices.map(i=><option key={i.id} value={i.id}>{i.invoice_number}</option>)}</select></label></div>
 <div className="flex flex-wrap justify-between gap-2"><h4 className="font-semibold">Products & labor</h4><button className="text-brand text-sm" disabled={!draft.original_invoice_id||draft.kind==='advance'} onClick={()=>void importItems()}>Import invoice items (replace lines)</button></div>
 {draft.lines.map(l=><div key={l.id} className="grid grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_1fr_1fr_auto] gap-2 items-end border-b border-subtle pb-3">
 <div className="col-span-2 lg:col-span-1">{draft.kind!=='advance'&&!l.source_line_id&&<InlineProductSearch value={l.model??''} onChange={v=>edit(l.id,{model:v,product_id:undefined})} onProductSelect={p=>edit(l.id,{product_id:p.id,description:p.name,model:p.manufacturer_model_number??'',unit_price:p.our_price??0,is_taxable:p.is_taxable!==false})} searchCatalog className={field} placeholder="Search product"/>}</div>
 <label className="col-span-2 lg:col-span-1 text-xs">Description<input className={field} value={l.description} onChange={e=>edit(l.id,{description:e.target.value})}/></label><label className="text-xs">Qty<input className={field} type="number" min="0.01" step="any" value={l.quantity} onChange={e=>edit(l.id,{quantity:Number(e.target.value)})}/></label><label className="text-xs">Rate<input className={field} type="number" min="0" step="0.01" readOnly={!!l.source_line_id} value={l.unit_price} onChange={e=>edit(l.id,{unit_price:Number(e.target.value)})}/></label><span className="text-sm">{formatCurrency(l.quantity*l.unit_price)}</span><button className="text-sm text-red-600" onClick={()=>patch({lines:draft.lines.filter(x=>x.id!==l.id)})}>Remove</button><label className="text-xs"><input type="checkbox" checked={l.is_taxable} disabled={draft.kind==='advance'||!!l.source_line_id} onChange={e=>edit(l.id,{is_taxable:e.target.checked})}/> Taxable</label></div>)}
 <div className="flex flex-wrap gap-3">{(draft.kind==='advance'?['advance']:['material','labor','custom']).map(t=><button key={t} className="border rounded px-3 py-2 text-sm" onClick={()=>patch({lines:[...draft.lines,line(t)]})}>+ {t==='material'?'Product':t==='labor'?'Labor':t==='custom'?'Custom':'Advance'}</button>)}</div>
 <div className="text-right font-semibold">Subtotal: {formatCurrency(total)}<p className="text-xs font-normal text-muted">Original invoice tax is evaluated when saved. Taxable partial returns and custom credits may require review.</p></div>
 <label>Disposition<select className={field} value={draft.disposition} onChange={e=>patch({disposition:e.target.value})}><option value="account">Customer account</option><option value="invoice">Apply to invoice</option><option value="refund">Refund</option></select></label><label>Notes<textarea className={field} value={draft.notes} onChange={e=>patch({notes:e.target.value})}/></label>
 <div className="flex justify-end gap-2"><button disabled={busy} className="border rounded-lg px-4 py-2" onClick={()=>setDraft(null)}>Cancel</button><button disabled={busy||!draft.contact_id||total<=0} className="bg-blue-600 text-white rounded-lg px-4 py-2 disabled:opacity-50" onClick={()=>void save()}>Save draft</button></div></div>}</section>;
}

import {buildQboAdvanceApplication,verifyQboAdvanceApplication} from '../_shared/qbo-credit-advance-application.mjs';
import {getSupabaseAdmin,getConnection,qboRequest,getQboIdByLocalId} from '../_shared/qbo-client.ts';
import {buildCreditAccountingExport,verifyCreditAccountingExport} from '../_shared/qbo-credit-accounting.mjs';
import {buildQboCreditApplication,verifyQboCreditApplication,buildQboMemoApplicationReversal,verifyQboMemoApplicationReversal} from '../_shared/qbo-credit-application.mjs';
type CreditApplicationSource = {source_entry_id:string;amount_cents:number|string};
type CreditAccountingMapping = {entry_id:string;object_ref:string;customer_ref:string;object_type:'payment'|'credit_memo'};

Deno.serve(async req=>{
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply(405,{error:'Method not allowed'});
 if(Deno.env.get('MJV_PAY_SANDBOX_QBO_CREDIT_EXPORT_ENABLED')!=='true'||!Deno.env.get('SUPABASE_URL')||Deno.env.get('SUPABASE_URL')!==Deno.env.get('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL'))return reply(503,{error:'Sandbox accounting export disabled'});
 const db=getSupabaseAdmin();
 const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return reply(401,{error:'Authentication required'});
 try{
 const {data:{user},error}=await db.auth.getUser(token);
 if(error||!user)return reply(401,{error:'Authentication required'});
 const {data:p}=await db.from('profiles').select('organization_id,role,is_active').eq('id',user.id).single();
 if(!p?.is_active||!['admin','finance'].includes(p.role))return reply(403,{error:'Finance access required'});
 const org=p.organization_id;
 const {memoId,applicationId,action,reason}=await req.json();
 const reversal=action==='reverse';
 if(reversal&&(!applicationId||typeof reason!=='string'||!reason.trim()||reason.trim().length>1000))return reply(400,{error:'Invalid reversal reason'});
 if(!applicationId&&!/^[0-9a-f-]{36}$/i.test(memoId??''))return reply(400,{error:'Invalid credit memo'});
 const connection=await getConnection(db,org);
 if(!connection||connection.environment!=='sandbox')return reply(409,{error:'Sandbox QuickBooks connection unavailable'});
 if(applicationId){
 if(!/^[0-9a-f-]{36}$/i.test(applicationId))return reply(400,{error:'Invalid application identity'});
 const realm=String(connection.realm_id);
 const {data:a}=await db.from('customer_credit_entries').select('id,contact_id,amount_cents').eq('organization_id',org).eq('id',applicationId).eq('entry_kind','application').single();
 const {data:link}=await db.from('customer_credit_applications').select('invoice_id').eq('entry_id',applicationId).single();
 const {data:existing,error:existingError}=await db.from('customer_credit_qbo_applications').select('state,payment_ref,reversal_state,reversal_reason').eq('organization_id',org).eq('realm_id',realm).eq('application_id',applicationId).maybeSingle();
 if(existingError)throw existingError;
 if(existing&&!reversal)return reply(200,{status:existing.state==='confirmed'&&!existing.reversal_state?'confirmed':'review_required'});
 if(reversal){
   if(existing?.state!=='confirmed')return reply(200,{status:'review_required'});
   if(existing.reversal_state){
     if(existing.reversal_reason!==reason.trim())return reply(409,{error:'Credit reversal replay mismatch'});
     return reply(200,{status:existing.reversal_state==='confirmed'?'confirmed':'review_required'});
   }
 }
 if(!a||!link)throw Error('Application unavailable');
 const {data:sourceRows,error:sourceError}=await db.from('customer_credit_application_sources').select('source_entry_id,amount_cents').eq('application_id',applicationId);
 if(sourceError)throw sourceError;
 const sources:CreditApplicationSource[]|null=sourceRows;
 if(!sources?.length)return reply(200,{status:'review_required'});
 sources.sort((left,right)=>left.source_entry_id.localeCompare(right.source_entry_id));
 const {data:exportRows,error:exportsError}=await db.from('customer_credit_qbo_exports')
   .select('entry_id,object_ref,customer_ref,object_type').eq('organization_id',org).eq('realm_id',realm)
   .in('entry_id',sources.map(source=>source.source_entry_id)).eq('state','confirmed');
 if(exportsError)throw exportsError;
 const exports:CreditAccountingMapping[]|null=exportRows;
 if(exports?.length!==sources.length)return reply(200,{status:'review_required'});
 const {data:i}=await db.from('invoices').select('qbo_invoice_id').eq('organization_id',org).eq('contact_id',a.contact_id).eq('id',link.invoice_id).single();
 const {data:c}=await db.from('contacts').select('qbo_customer_id').eq('organization_id',org).eq('id',a.contact_id).single();
 const customerId=String(c?.qbo_customer_id??'');
 if(!i?.qbo_invoice_id||exports.some(source=>source.customer_ref!==customerId))throw Error('Application mapping unavailable');
 const invoice=await qboRequest(db,connection,'GET','invoice/'+encodeURIComponent(String(i.qbo_invoice_id)));
 if(!invoice.ok||String(invoice.data?.Invoice?.Id)!==String(i.qbo_invoice_id))throw Error('Provider invoice mapping mismatch');
 const amountCents=-Number(a.amount_cents);
 if(!reversal&&!(Math.round(Number(invoice.data.Invoice.Balance)*100)>=amountCents))throw Error('Insufficient QuickBooks invoice balance');
 const credits=[];
 const advances=[];
 for(const source of sources){
   const mapping=exports.find(item=>item.entry_id===source.source_entry_id);
   if(!mapping)throw Error('Provider credit mapping unavailable');
   const allocated=Number(source.amount_cents);
   if(mapping.object_type==='payment'){
     const {data:entry,error:entryError}=await db.from('customer_credit_entries').select('amount_cents')
       .eq('organization_id',org).eq('contact_id',a.contact_id).eq('id',source.source_entry_id).eq('entry_kind','advance').single();
     if(entryError||!entry)throw Error('Advance receipt unavailable');
     const response=await qboRequest(db,connection,'GET','payment/'+encodeURIComponent(mapping.object_ref));
     if(!response.ok)throw Error('QuickBooks advance unavailable');
     const update=buildQboAdvanceApplication({payment:response.data.Payment,
       mapping:{paymentId:mapping.object_ref,customerId,entryId:source.source_entry_id,receiptCents:entry.amount_cents},
       invoice:invoice.data.Invoice,amountCents:allocated,reversal});
     advances.push({update});
   }else{
     const result=await qboRequest(db,connection,'GET','creditmemo/'+encodeURIComponent(mapping.object_ref));
     if(!result.ok||String(result.data?.CreditMemo?.Id)!==mapping.object_ref)throw Error('Provider credit mapping mismatch');
     credits.push({amountCents:allocated,credit:result.data.CreditMemo});
   }
 }
 const memoCents=credits.reduce((sum,credit)=>sum+credit.amountCents,0);
 const payload=credits.length?buildQboCreditApplication({applicationId,amountCents:memoCents,customerId,invoice:invoice.data.Invoice,credits,reversal}):null;
 if(reversal){
   let memoUpdate=null;
   if(payload){
     const ref=existing?.payment_ref;
     if(!ref||!/^\d+$/.test(ref))throw Error('QuickBooks application payment unavailable');
     const remote=await qboRequest(db,connection,'GET','payment/'+ref);
     if(!remote.ok)throw Error('QuickBooks application payment unavailable');
     memoUpdate=buildQboMemoApplicationReversal(remote.data?.Payment,payload,ref);
   }
   const reservation=await db.rpc('reserve_credit_qbo_reversal',{p_org:org,p_application:applicationId,p_realm:realm,p_actor:user.id,p_reason:reason});
   if(reservation.error)throw reservation.error;
   if(reservation.data!=='reserved')return reply(200,{status:reservation.data});
   let verified=false;
   try{
     const requestKey='rev-'+applicationId.replaceAll('-','');
     for(const [index,{update}] of advances.entries()){
       const result=await qboRequest(db,connection,'POST','payment?requestid='+requestKey+'a'+index.toString(36),update.payload);
       if(!result.ok)throw Error('Advance reversal requires review');
       verifyQboAdvanceApplication(result.data?.Payment,update);
     }
     if(memoUpdate&&payload){
       const result=await qboRequest(db,connection,'POST','payment?requestid='+requestKey+'m',memoUpdate);
       if(!result.ok)throw Error('Credit Memo reversal requires review');
       verifyQboMemoApplicationReversal(result.data?.Payment,memoUpdate,payload);
     }
     verified=true;
   }catch{/* An uncertain or partial update is held for review. */}
   const finish=await db.rpc('finish_credit_qbo_reversal',{p_org:org,p_application:applicationId,p_realm:realm,p_verified:verified});
   if(finish.error)throw finish.error;
   return reply(200,{status:finish.data?'confirmed':'review_required'});
 }
 const reservation=await db.rpc('reserve_credit_qbo_application',{p_org:org,p_application:applicationId,p_source:sources[0].source_entry_id,p_realm:realm,p_invoice:String(i.qbo_invoice_id)});
 if(reservation.error)throw reservation.error;
 if(!reservation.data)return reply(200,{status:'already_reserved'});
 let paymentRef=null;
 let verified=false;
 try{
   for(const [index,{update}] of advances.entries()){
     // Intuit request IDs are capped at 50 characters.
     const requestId='adv-'+applicationId.replaceAll('-','')+index.toString(36);
     const result=await qboRequest(db,connection,'POST','payment?requestid='+requestId,update.payload);
     if(!result.ok)throw Error('Advance application requires review');
     verifyQboAdvanceApplication(result.data?.Payment,update);
   }
   if(payload){
     const result=await qboRequest(db,connection,'POST','payment?requestid=apply-'+applicationId,payload);
     if(!result.ok)throw Error('Credit Memo application requires review');
     paymentRef=verifyQboCreditApplication(result.data?.Payment,payload);
   }
   verified=true;
 }catch{/* A partial or uncertain provider write stays reserved for review. */}
 const finish=verified&&!payload
   ? await db.rpc('confirm_credit_qbo_advance_application',{p_org:org,p_application:applicationId,p_realm:realm})
   : await db.rpc('finish_credit_qbo_application',{p_org:org,p_application:applicationId,p_realm:realm,p_payment:paymentRef});
 if(finish.error)throw finish.error;
 return reply(200,{status:finish.data?'confirmed':'review_required'});
 }
 const {data:memo}=await db.from('credit_memos').select('*').eq('organization_id',org).eq('id',memoId).single();
 const {data:entry}=await db.from('customer_credit_entries').select('*').eq('organization_id',org).eq('credit_memo_id',memoId).in('entry_kind',['adjustment','advance']).single();
 if(!memo||!entry)throw Error('Issued credit unavailable');
 const {data:contact}=await db.from('contacts').select('qbo_customer_id').eq('organization_id',org).eq('id',memo.contact_id).single();
 const customerId=String(contact?.qbo_customer_id??'');
 if(!/^\d+$/.test(customerId))throw Error('Customer mapping unavailable');
 const customer=await qboRequest(db,connection,'GET','customer/'+customerId);
 if(!customer.ok||String(customer.data?.Customer?.Id)!==customerId)throw Error('Customer verification failed');
 const items=[];
 if(entry.entry_kind==='adjustment')for(const line of memo.lines){
 if(!line.product_id){const fallback=line.item_type==='labor'?connection.service_labor_item_id:connection.service_parts_item_id;if(!fallback)throw Error('Item mapping required');items.push(String(fallback));continue;}
 const {data:product}=await db.from('products').select('id').eq('organization_id',org).eq('id',line.product_id).single();
 if(!product)throw Error('Product unavailable');
 const mapped=await getQboIdByLocalId(db,org,'item',product.id);
 if(!mapped)throw Error('Item mapping required');
 items.push(String(mapped));
 }
 for(const item of new Set(items)){if(!/^\d+$/.test(item))throw Error('Invalid item mapping');const remote=await qboRequest(db,connection,'GET','item/'+item);if(!remote.ok||String(remote.data?.Item?.Id)!==item||remote.data?.Item?.Active===false)throw Error('Item mapping unavailable');}
 let originalInvoice=null;
 if(Number(memo.tax_amount)>0){
 const {data:original}=await db.from('invoices').select('qbo_invoice_id,tax_amount,contact_id').eq('organization_id',org).eq('id',memo.original_invoice_id).single();
 if(!original?.qbo_invoice_id||original.contact_id!==memo.contact_id)throw Error('Original invoice mapping required');
 const remote=await qboRequest(db,connection,'GET','invoice/'+encodeURIComponent(String(original.qbo_invoice_id)));
 originalInvoice=remote.data?.Invoice;
 if(!remote.ok||String(originalInvoice?.Id)!==String(original.qbo_invoice_id)||Math.round(Number(originalInvoice?.TxnTaxDetail?.TotalTax)*100)!==Math.round(Number(original.tax_amount)*100))throw Error('Historical invoice tax mismatch');
 }
 const {data:priorExport,error:priorError}=await db.from('customer_credit_qbo_exports').select('state').eq('organization_id',org).eq('realm_id',String(connection.realm_id)).eq('entry_id',entry.id).maybeSingle();
 if(priorError)throw priorError;
 if(priorExport)return reply(200,{status:priorExport.state==='confirmed'?'confirmed':'review_required'});
 const document=buildCreditAccountingExport({entry,memo,customerId,items,originalInvoice});
 const realm=String(connection.realm_id);
 const {data:reserved,error:reserveError}=await db.rpc('reserve_credit_qbo_export',{p_org:org,p_entry:entry.id,p_realm:realm,p_customer:customerId,p_type:document.type});
 if(reserveError)throw reserveError;
 if(!reserved)return reply(200,{status:'already_reserved'});
 let remoteId=null;
 try{
 const result=await qboRequest(db,connection,'POST',(document.type==='payment'?'payment':'creditmemo')+'?requestid=credit-'+entry.id,document.payload);
 if(!result.ok)throw Error('Accounting export uncertain');
 remoteId=verifyCreditAccountingExport({remote:result.data?.[document.entity],document,entry,customerId});
 }catch{/* never blindly resend */}
 const {data:confirmed,error:finishError}=await db.rpc('finish_credit_qbo_export',{p_org:org,p_entry:entry.id,p_realm:realm,p_ref:remoteId});
 if(finishError)throw finishError;
 return reply(200,{status:confirmed?'confirmed':'review_required'});
 }catch{return reply(409,{error:'Accounting export requires review'});}
});

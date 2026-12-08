import { getSupabaseAdmin,qboRequest,getConnection,type QBOConnection } from './qbo-client.ts';
import { assertMjvPayQboInvoiceCapacity, findMjvPayAccountingPayment, matchMjvPayAccountingPayment, executeMjvPayQboExport } from './qbo-invoice-payment-classification.ts';
async function loadReceipt(supabase:ReturnType<typeof getSupabaseAdmin>,organizationId:string,paymentId:unknown){
 if(typeof paymentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId))throw Error('Invalid receipt identity');
 const {data:p,error}=await supabase.from('payments').select('id,invoice_id,amount,convenience_fee_amount,payment_date,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id,qbo_payment_id').eq('id',paymentId).eq('organization_id',organizationId).maybeSingle();
 if(error||!p||p.payment_processor!=='stripe'||p.provider_environment!=='sandbox'||!p.stripe_payment_intent_id)throw Error('Receipt unavailable');
 const {data:invoice,error:invoiceError}=await supabase.from('invoices').select('id,contact_id,qbo_invoice_id').eq('id',p.invoice_id).eq('organization_id',organizationId).maybeSingle();
 if(invoiceError||!invoice?.qbo_invoice_id)throw Error('Invoice mapping unavailable');
 const {data:contact,error:contactError}=await supabase.from('contacts').select('qbo_customer_id').eq('id',invoice.contact_id).eq('organization_id',organizationId).maybeSingle();
 if(contactError||!contact?.qbo_customer_id)throw Error('Customer mapping unavailable');
 const {data:account,error:accountError}=await supabase.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',organizationId).eq('environment','sandbox').maybeSingle();
 if(accountError||!account||account.stripe_account_id!==p.provider_merchant_account_id)throw Error('Connect account unavailable');
 return {paymentId:p.id,intent:p.stripe_payment_intent_id,environment:p.provider_environment,processor:p.payment_processor,
  amount:p.amount,fee:p.convenience_fee_amount??0,date:p.payment_date,customerId:String(contact.qbo_customer_id),
  invoiceId:String(invoice.qbo_invoice_id),existingQboId:p.qbo_payment_id,reversed:false};
}

export async function exportMjvPayReceipt(supabase:ReturnType<typeof getSupabaseAdmin>,connection:QBOConnection,organizationId:string,paymentId:unknown){
 if(connection.environment!=='sandbox')throw Error('Sandbox accounting connection unavailable');
 const receipt=await loadReceipt(supabase,organizationId,paymentId);
 if(connection.organization_id!==organizationId)throw Error('Accounting tenant mismatch');
 const {data:existing,error}=await supabase.from('mjv_pay_qbo_exports').select('state,sandbox_realm_id,qbo_payment_id').eq('organization_id',organizationId).eq('payment_id',receipt.paymentId).maybeSingle();
 if(error)throw error;
 if(existing){
  if(existing.sandbox_realm_id===null)return {status:'manual_review'};
  if(existing.sandbox_realm_id!==connection.realm_id)throw Error('Export belongs to another QuickBooks company');
  if(existing.state==='confirmed'){
   // Confirmation may commit after the initial receipt read.
   let boundId = receipt.existingQboId;
   if (boundId == null) {
    const { data: payment, error: readError } = await supabase.from('payments')
      .select('qbo_payment_id').eq('id', receipt.paymentId).eq('organization_id', organizationId).maybeSingle();
    if (readError) throw readError;
    boundId = payment?.qbo_payment_id;
   }
   if (!existing.qbo_payment_id || String(existing.qbo_payment_id) !== String(boundId)) {
    throw Error('Accounting payment binding requires review');
   }
   return {status:'confirmed'};
  }
  return recoverMjvPayQboExport(supabase,connection,organizationId,receipt.paymentId);
 }
 if(receipt.existingQboId!=null)throw Error('Accounting payment binding requires review');
 const remote=await qboRequest(supabase,connection,'GET','invoice/'+encodeURIComponent(receipt.invoiceId));
 if(!remote.ok)throw Error('QuickBooks invoice unavailable');
 assertMjvPayQboInvoiceCapacity(remote.data?.Invoice,receipt);
 const status=await executeMjvPayQboExport({organizationId,db:supabase,sandbox:true,realm:connection.realm_id,receipt,
  request:(path,body)=>qboRequest(supabase,connection,'POST',path,body)});
 return {status};
}

export async function runScheduledQboExports(db:ReturnType<typeof getSupabaseAdmin>,env:(key:string)=>string|undefined){
 if(env('MJV_PAY_SANDBOX_QBO_EXPORT_ENABLED')!=='true'||env('MJV_PAY_SANDBOX_QBO_SCHEDULER_ENABLED')!=='true'||!env('SUPABASE_URL')||env('SUPABASE_URL')!==env('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL'))return {status:'disabled'};
 const {data,error}=await db.rpc('list_sandbox_mjv_pay_qbo_scheduled_candidates');
 if(error)throw error;
 let confirmed=0,recovered=0,review=0,processed=0;
 const started=Date.now();
 const {data:recoveries,error:recoveryError}=await db.rpc('claim_sandbox_mjv_pay_qbo_recovery_candidates');
 if(recoveryError)throw recoveryError;
 for(const row of recoveries??[]){
  try{
   const connection=await getConnection(db,row.organization_id);
   if(!connection||connection.environment!=='sandbox')throw Error('Sandbox accounting connection unavailable');
   const result=await recoverMjvPayQboExport(db,connection,row.organization_id,row.payment_id);
   if(result.status==='confirmed')recovered++;
   else review++;
  }catch{review++;}
 }
 for(const row of data??[]){
  if(Date.now()-started>12000)break;
  try{
   const claim=await db.rpc('claim_sandbox_mjv_pay_qbo_export_check',{p_org:row.organization_id,p_payment:row.payment_id});
   if(claim.error)throw claim.error;
   if(claim.data!==true)continue;
   processed++;
   const connection=await getConnection(db,row.organization_id);
   if(!connection||connection.environment!=='sandbox')throw Error('Sandbox accounting connection unavailable');
   const result=await exportMjvPayReceipt(db,connection,row.organization_id,row.payment_id);
   if(result.status==='confirmed')confirmed++;
   else if(result.status==='review_required')review++;
  }catch{review++;}
 }
 return {status:review?'review_required':'completed',confirmed,recovered,review,processed};
}

export async function recoverMjvPayQboExport(db:ReturnType<typeof getSupabaseAdmin>,connection:QBOConnection,org:string,paymentId:unknown,qboId?:unknown){
 if(connection.environment!=='sandbox'||typeof paymentId!=='string'||!/^[0-9a-f-]{36}$/i.test(paymentId)
  ||(qboId!==undefined&&(typeof qboId!=='string'||!/^\d+$/.test(qboId))))throw Error('Invalid recovery identity');
 const {data:e,error}=await db.from('mjv_pay_qbo_exports').select('state,sandbox_realm_id,qbo_payment_id').eq('organization_id',org).eq('payment_id',paymentId).maybeSingle();
 if(error||!e||(e.sandbox_realm_id!==null&&e.sandbox_realm_id!==connection.realm_id))throw Error('Export unavailable for this QuickBooks company');
 if(e.state==='confirmed'){
  if(qboId!==undefined&&qboId!==e.qbo_payment_id)throw Error('Accounting payment already confirmed');
  return {status:'confirmed'};
 }
 const receipt=await loadReceipt(db,org,paymentId);
 let found:string|null=null;
 if(typeof qboId==='string'){
  const result=await qboRequest(db,connection,'GET','payment/'+encodeURIComponent(qboId));
  if(!result.ok||String(result.data?.Payment?.Id)!==qboId)throw Error('Provider payment identity mismatch');
  found=matchMjvPayAccountingPayment(result.data?.Payment,receipt);
  if(!found)throw Error('Provider allocation mismatch');
 }else{
  if(!e.sandbox_realm_id)return {status:'manual_review'};
  found=await findMjvPayAccountingPayment({receipt,request:path=>qboRequest(db,connection,'GET',path)});
  if(!found)return {status:'review_required'};
 }
 const finish=await db.rpc('finish_sandbox_mjv_pay_qbo_export',{p_org:org,p_payment:paymentId,p_qbo_id:found,p_realm:connection.realm_id});
 if(finish.error||finish.data!==true)throw Error('Recovery requires review');
 return {status:'confirmed'};
}

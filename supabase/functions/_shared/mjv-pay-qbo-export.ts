import { getSupabaseAdmin,qboRequest,getConnection } from './qbo-client.ts';
import { executeMjvPayQboExport } from './qbo-invoice-payment-classification.ts';
export async function exportMjvPayReceipt(supabase:ReturnType<typeof getSupabaseAdmin>,connection:any,organizationId:string,paymentId:unknown){
 if(typeof paymentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId))throw Error('Invalid receipt identity');
 const {data:p,error}=await supabase.from('payments').select('id,invoice_id,amount,convenience_fee_amount,payment_date,payment_processor,provider_environment,provider_merchant_account_id,stripe_payment_intent_id,qbo_payment_id').eq('id',paymentId).eq('organization_id',organizationId).maybeSingle();
 if(error||!p)throw Error('Receipt unavailable');
 const {data:invoice,error:invoiceError}=await supabase.from('invoices').select('id,contact_id,qbo_invoice_id').eq('id',p.invoice_id).eq('organization_id',organizationId).maybeSingle();
 if(invoiceError||!invoice?.qbo_invoice_id)throw Error('Invoice mapping unavailable');
 const {data:contact,error:contactError}=await supabase.from('contacts').select('qbo_customer_id').eq('id',invoice.contact_id).eq('organization_id',organizationId).maybeSingle();
 if(contactError||!contact?.qbo_customer_id)throw Error('Customer mapping unavailable');
 const {data:account,error:accountError}=await supabase.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',organizationId).eq('environment','sandbox').maybeSingle();
 if(accountError||!account||account.stripe_account_id!==p.provider_merchant_account_id)throw Error('Connect account unavailable');
 const remote=await qboRequest(supabase,connection,'GET','invoice/'+encodeURIComponent(String(invoice.qbo_invoice_id)));
 if(!remote.ok||String(remote.data?.Invoice?.Id)!==String(invoice.qbo_invoice_id)||String(remote.data?.Invoice?.CustomerRef?.value)!==String(contact.qbo_customer_id))throw Error('Provider invoice mapping mismatch');
 const status=await executeMjvPayQboExport({organizationId,db:supabase,sandbox:true,receipt:{paymentId:p.id,intent:p.stripe_payment_intent_id,environment:p.provider_environment,processor:p.payment_processor,amount:p.amount,fee:p.convenience_fee_amount??0,date:p.payment_date,customerId:String(contact.qbo_customer_id),invoiceId:String(invoice.qbo_invoice_id),existingQboId:p.qbo_payment_id,reversed:false},request:(path,body)=>qboRequest(supabase,connection,'POST',path,body)});
 return {status};
}

export async function runScheduledQboExports(db:ReturnType<typeof getSupabaseAdmin>,env:(key:string)=>string|undefined){
 if(env('MJV_PAY_SANDBOX_QBO_EXPORT_ENABLED')!=='true'||env('MJV_PAY_SANDBOX_QBO_SCHEDULER_ENABLED')!=='true'||!env('SUPABASE_URL')||env('SUPABASE_URL')!==env('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL'))return {status:'disabled'};
 const {data,error}=await db.rpc('list_sandbox_mjv_pay_qbo_scheduled_candidates');
 if(error)throw error;
 let confirmed=0,review=0,processed=0;
 const started=Date.now();
 for(const row of data??[]){
  if(Date.now()-started>12000)break;
  processed++;
  try{
   const connection=await getConnection(db,row.organization_id);
   if(!connection||connection.environment!=='sandbox')throw Error('Sandbox accounting connection unavailable');
   const result=await exportMjvPayReceipt(db,connection,row.organization_id,row.payment_id);
   if(result.status==='confirmed')confirmed++;
   else if(result.status==='review_required')review++;
  }catch{review++;}
 }
 return {status:review?'review_required':'completed',confirmed,review,processed};
}

import { getSupabaseAdmin,qboRequest,getConnection } from './qbo-client.ts';
import { classifyInvoiceOnlyQboPayment, executeMjvPayQboExport } from './qbo-invoice-payment-classification.ts';
export async function exportMjvPayReceipt(supabase:ReturnType<typeof getSupabaseAdmin>,connection:any,organizationId:string,paymentId:unknown){
 if(typeof paymentId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId))throw Error('Invalid receipt identity');
 if(connection.environment!=='sandbox'||connection.organization_id!==organizationId)throw Error('Accounting connection mismatch');
 const {data:claimed,error:claimError}=await supabase.rpc('claim_sandbox_mjv_pay_qbo_export_check',{p_org:organizationId,p_payment:paymentId});
 if(claimError)throw claimError;
 if(!claimed)return {status:'already_reserved'};
 try{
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
 const finished=await supabase.rpc('finish_sandbox_mjv_pay_qbo_export_check',{p_org:organizationId,p_payment:paymentId,p_outcome:status==='review_required'?'review_required':'completed'});
 if(finished.error||finished.data!==true)throw Error('Accounting check outcome unavailable');
 return {status};
 }catch(error){await supabase.rpc('finish_sandbox_mjv_pay_qbo_export_check',{p_org:organizationId,p_payment:paymentId,p_outcome:'review_required'});throw error;}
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

export async function recoverMjvPayQboExport(db:ReturnType<typeof getSupabaseAdmin>,connection:any,org:string,paymentId:unknown,qboId:unknown){
 if(connection.environment!=='sandbox'||connection.organization_id!==org||typeof paymentId!=='string'||!/^[0-9a-f-]{36}$/i.test(paymentId)||typeof qboId!=='string'||!/^\d+$/.test(qboId))throw Error('Invalid recovery identity');
 const {data:e,error}=await db.from('mjv_pay_qbo_exports').select('state').eq('organization_id',org).eq('payment_id',paymentId).maybeSingle();
 if(error||!e||e.state==='confirmed')throw Error('Export unavailable for review');
 const {data:p,error:pe}=await db.from('payments').select('invoice_id,amount,convenience_fee_amount,stripe_payment_intent_id,provider_merchant_account_id,payment_processor,provider_environment').eq('organization_id',org).eq('id',paymentId).maybeSingle();
 if(pe||!p||p.payment_processor!=='stripe'||p.provider_environment!=='sandbox')throw Error('Receipt unavailable');
 const {data:a,error:ae}=await db.from('mjv_pay_connect_accounts').select('stripe_account_id').eq('organization_id',org).eq('environment','sandbox').maybeSingle();
 if(ae||!a||a.stripe_account_id!==p.provider_merchant_account_id)throw Error('Account mismatch');
 const {data:i,error:ie}=await db.from('invoices').select('qbo_invoice_id,contact_id').eq('organization_id',org).eq('id',p.invoice_id).maybeSingle();
 if(ie||!i?.qbo_invoice_id)throw Error('Invoice mapping unavailable');
 const {data:contact,error:ce}=await db.from('contacts').select('qbo_customer_id').eq('organization_id',org).eq('id',i.contact_id).maybeSingle();
 if(ce||!contact?.qbo_customer_id)throw Error('Customer mapping unavailable');
 const result=await qboRequest(db,connection,'GET','payment/'+encodeURIComponent(qboId));
 const remote=result.data?.Payment;
 if(!result.ok||!remote||String(remote.Id)!==qboId||remote.PaymentRefNum!==p.stripe_payment_intent_id||String(remote.CustomerRef?.value)!==String(contact.qbo_customer_id))throw Error('Provider payment identity mismatch');
 const classified=classifyInvoiceOnlyQboPayment(remote);
 if(!classified.ok||classified.allocations.length!==1||classified.allocations[0].invoiceId!==String(i.qbo_invoice_id)||classified.allocations[0].principalCents!==Math.round((Number(p.amount)-Number(p.convenience_fee_amount??0))*100))throw Error('Provider allocation mismatch');
 const finish=await db.rpc('finish_sandbox_mjv_pay_qbo_export',{p_org:org,p_payment:paymentId,p_qbo_id:qboId});
 if(finish.error||finish.data!==true)throw Error('Recovery requires review');
 return {status:'confirmed'};
}

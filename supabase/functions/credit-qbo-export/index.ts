import {getSupabaseAdmin,getConnection,qboRequest,getQboIdByLocalId} from '../_shared/qbo-client.ts';
import {buildCreditAccountingExport,verifyCreditAccountingExport} from '../_shared/qbo-credit-accounting.mjs';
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
 const {memoId}=await req.json();
 if(!/^[0-9a-f-]{36}$/i.test(memoId??''))return reply(400,{error:'Invalid credit memo'});
 const connection=await getConnection(db,org);
 if(!connection||connection.environment!=='sandbox')return reply(409,{error:'Sandbox QuickBooks connection unavailable'});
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

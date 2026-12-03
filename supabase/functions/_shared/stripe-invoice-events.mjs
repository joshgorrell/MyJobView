// Verify raw webhook bytes before parsing. Never use unverified metadata for tenant routing.
export async function verifyStripeInvoiceEvent({raw,signature,secret,now=Date.now(),cryptoImpl=globalThis.crypto}){
 if(typeof raw!=='string'||raw.length>1048576||typeof signature!=='string'||signature.length>4096||typeof secret!=='string'||!secret.startsWith('whsec_'))throw Error('Invalid webhook');
 const fields=signature.split(',').map(v=>v.split('='));
 const times=fields.filter(v=>v[0]==='t');
 if(times.length!==1||!/^\d+$/.test(times[0][1]))throw Error('Invalid timestamp');
 const t=Number(times[0][1]);if(!Number.isSafeInteger(t)||Math.abs(now/1000-t)>300)throw Error('Expired webhook');
 const key=await cryptoImpl.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=new Uint8Array(await cryptoImpl.subtle.sign('HMAC',key,new TextEncoder().encode(t+'.'+raw)));
 const expected=Array.from(mac,x=>x.toString(16).padStart(2,'0')).join('');
 const matches=fields.filter(v=>v[0]==='v1'&&/^[a-f0-9]{64}$/.test(v[1])).map(v=>{let diff=0;for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^v[1].charCodeAt(i);return diff===0;});
 if(!matches.includes(true))throw Error('Invalid signature');
 const event=JSON.parse(raw);
 if(event.livemode!==false||!/^evt_[A-Za-z0-9]+$/.test(event.id)||typeof event.type!=='string')throw Error('Invalid sandbox event');
 return event;
}
export function classifyStripeInvoiceEvent(event){
 const object=event.data?.object;
 const types={'checkout.session.completed':'settlement','checkout.session.async_payment_succeeded':'settlement','checkout.session.async_payment_failed':'payment_failure','payment_intent.payment_failed':'payment_failure','charge.refunded':'refund_review','refund.created':'refund_review','refund.updated':'refund_review','charge.dispute.created':'dispute_review','charge.dispute.closed':'dispute_review'};
 const kind=types[event.type];if(!kind)return null;
 const intent=object?.object==='payment_intent'?object.id:object?.payment_intent;
 const session=object?.object==='checkout.session'?object.id:null;
 if(!/^pi_[A-Za-z0-9]+$/.test(intent??'')&&!/^cs_test_[A-Za-z0-9]+$/.test(session??''))throw Error('Missing payment reference');
 return {eventId:event.id,kind,intentId:/^pi_[A-Za-z0-9]+$/.test(intent??'')?intent:null,sessionId:/^cs_test_[A-Za-z0-9]+$/.test(session??'')?session:null};
}

export async function readStripeWebhookBody(request,max=1048576){
 const reader=request.body?.getReader();if(!reader)throw Error('Missing body');
 const decoder=new TextDecoder('utf-8',{fatal:true});let total=0,raw='';
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error('Body too large');raw+=decoder.decode(value,{stream:true});}return raw+decoder.decode();}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
}
export async function authenticateStripeInvoiceWebhook(request,binding,now=Date.now()){
 const raw=await readStripeWebhookBody(request),signature=request.headers.get('stripe-signature');
 let event;
 try{event=await verifyStripeInvoiceEvent({raw,signature,secret:binding.signing_secret,now});}
 catch(error){if(!binding.previous_signing_secret)throw error;event=await verifyStripeInvoiceEvent({raw,signature,secret:binding.previous_signing_secret,now});}
 if(event.account!==undefined&&event.account!==binding.merchant_account_id)throw Error('Merchant mismatch');
 return {event,normalized:classifyStripeInvoiceEvent(event)};
}

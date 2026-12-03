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

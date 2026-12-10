import {useEffect,useRef,useState} from 'react';
import {loadStripe,type Stripe,type StripeElements} from '@stripe/stripe-js';
import {supabase} from '../../lib/supabase';
export function CreditAdvanceCheckout({memoId,revision,method,onClose,onComplete}:{memoId:string;revision:number;method:'card'|'ach';onClose:()=>void;onComplete:()=>void}){
 const mount=useRef<HTMLDivElement>(null),stripeRef=useRef<Stripe|null>(null),elementsRef=useRef<StripeElements|null>(null);
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[started,setStarted]=useState(false);
 const running=useRef(false);
 useEffect(()=>()=>{elementsRef.current?.getElement('payment')?.destroy();},[]);
 async function start(){
 if(running.current)return;running.current=true;setBusy(true);setError('');
 try{
 const {data,error}=await supabase.functions.invoke('mjv-pay-credit-checkout',{body:{memoId,revision,method,action:'start'}});
 if(error||!data?.publishableKey?.startsWith('pk_test_')||!/^acct_[A-Za-z0-9]+$/.test(data.accountId)||typeof data.clientSecret!=='string')throw Error('Checkout unavailable');
 const stripe=await loadStripe(data.publishableKey,{stripeAccount:data.accountId});
 if(!stripe||!mount.current)throw Error('Payment form unavailable');
 const elements=stripe.elements({clientSecret:data.clientSecret});
 stripeRef.current=stripe;elementsRef.current=elements;
 const payment=elements.create('payment');payment.on('ready',()=>setReady(true));payment.mount(mount.current);
 setStarted(true);
 }catch{setError('Unable to open payment form. Use Recover payment before trying again.');setStarted(true);}finally{running.current=false;setBusy(false);}
 }
 async function submitPayment(){
 if(running.current||!stripeRef.current||!elementsRef.current||!ready)return;
 running.current=true;setBusy(true);setError('');
 try{
 const result=await stripeRef.current.confirmPayment({elements:elementsRef.current,confirmParams:{return_url:window.location.origin+'/credit-memos'},redirect:'if_required'});
 if(result.error){setError(result.error.message||'Payment could not be confirmed.');return;}
 // The browser never posts credit. Signed provider evidence does that.
 onComplete();
 }catch{setError('Payment confirmation uncertain. Recover the payment before retrying.');}finally{running.current=false;setBusy(false);}
 }
 return <div className="border border-subtle rounded-lg p-4 space-y-3"><h4 className="font-semibold">Receive {method==='card'?'card':'ACH'} advance</h4><p className="text-sm text-muted">Sandbox only. Credit is posted after verified settlement. ACH may take several days.</p>{error&&<p role="alert" className="text-red-600">{error}</p>}<div ref={mount}/><div className="flex flex-wrap gap-2"><button disabled={busy} className="border rounded px-3 py-2" onClick={onClose}>Close</button>{!started?<button disabled={busy} className="bg-blue-600 text-white rounded px-3 py-2" onClick={()=>void start()}>Open secure payment form</button>:<button disabled={!ready||busy} className="bg-blue-600 text-white rounded px-3 py-2 disabled:opacity-50" onClick={()=>void submitPayment()}>Confirm payment</button>}</div></div>;
}

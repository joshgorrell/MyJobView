import { useEffect,useState } from 'react';
import { supabase } from '../../lib/supabase';
import { estimateDealerProcessingFee } from '../../lib/mjvPayFeeEstimate.mjs';
interface Pricing { card_basis_points:number;card_fixed_cents:number;ach_basis_points:number;ach_fixed_cents:number;ach_cap_cents:number|null;effective_at:string }
const money=(c:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
export function MjvPayPricing({organizationId}:{organizationId:string}){
 const [pricing,setPricing]=useState<Pricing|null>(null);
 const [status,setStatus]=useState('loading');
 const [amount,setAmount]=useState('100.00');
 useEffect(()=>{let active=true;setPricing(null);setStatus('loading');
 void supabase.functions.invoke('mjv-pay-connect-status?action=pricing',{body:{}}).then(({data,error})=>{if(!active)return;if(error){setStatus('error');return;}setPricing(data?.pricing??null);setStatus('ready');}).catch(()=>{if(active)setStatus('error');});
 return()=>{active=false;};},[organizationId]);
 const cents=/^\d{1,8}(\.\d{1,2})?$/.test(amount)?Math.round(Number(amount)*100):0;
 return <section aria-label="Processing pricing" className="space-y-2 border-t pt-4">
 <h3 className="font-semibold">Processing pricing</h3><p className="text-xs text-gray-600">Sandbox configuration only. These rates are not applied to payments.</p>
 {status==='loading'?<p role="status">Loading pricing…</p>:status==='error'?<p role="alert">Pricing unavailable.</p>:!pricing?<p className="text-sm">No effective pricing configured.</p>:<>
 <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt>Card</dt><dd className="font-medium">{pricing.card_basis_points/100}% + {money(pricing.card_fixed_cents)}</dd></div><div><dt>ACH</dt><dd className="font-medium">{pricing.ach_basis_points/100}% + {money(pricing.ach_fixed_cents)}{pricing.ach_cap_cents!==null?' · cap '+money(pricing.ach_cap_cents):''}</dd></div></dl>
 <p className="text-xs">Effective {new Date(pricing.effective_at).toLocaleDateString()}</p>
 <label className="block text-sm">Example payment amount ($)<input className="ml-2 w-32 rounded border p-2" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
 {cents>0&&<p className="text-sm">Estimated card fee: {money(estimateDealerProcessingFee(cents,'card',pricing))} · ACH: {money(estimateDealerProcessingFee(cents,'ach',pricing))}</p>}
 </>}
 </section>;
}

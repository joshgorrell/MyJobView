import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {useAuth} from '../../contexts/AuthContext';
export function TellUsGlobalControl(){
 const {user}=useAuth();
 const [enabled,setEnabled]=useState<boolean|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{let active=true;setEnabled(null);setError('');if(user)void supabase.rpc('tell_us_get_control').then(({data,error})=>{if(active&&!error&&typeof data==='boolean')setEnabled(data);});return()=>{active=false;};},[user?.id]);
 if(enabled===null)return null;
 async function change(){
  setBusy(true);setError('');
  try{const {data,error}=await supabase.rpc('tell_us_set_control',{p_enabled:!enabled});if(error||typeof data!=='boolean')throw Error('Save failed');setEnabled(data);}catch{setError('Unable to save Tell Us setting.');}finally{setBusy(false);}
 }
 return (
  <details className="relative ml-auto shrink-0 text-sm">
   <summary className="cursor-pointer rounded-lg border border-subtle px-3 py-2 text-secondary">Tell Us AI</summary>
   <div className="absolute right-0 z-30 mt-1 w-56 rounded-lg border border-subtle bg-canvas p-3 shadow-lg">
    <h3 className="font-semibold">Investigation</h3>
    <p className="mt-1 text-muted">Applies across dealers. Reports always go to the Global Admin mailbox.</p>
    <button type="button" role="switch" aria-label="Tell Us AI investigation" aria-checked={enabled} disabled={busy}
     onClick={change} className="mt-2 min-h-10 rounded-lg border border-subtle px-3">{enabled?'Enabled':'Disabled'}</button>
    {error&&<p role="alert" className="mt-1 text-danger">{error}</p>}
   </div>
  </details>
 );
}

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
 return <section className="rounded-lg border p-4 mb-4"><h3 className="font-semibold">Tell Us AI investigation</h3><p className="text-sm">Platform-wide. When disabled, reports still go to the Global Admin mailbox.</p><button type="button" role="switch" aria-checked={enabled} disabled={busy} onClick={change} className="mt-2 rounded border px-3 py-2">{enabled?'Enabled':'Disabled'}</button>{error&&<p role="alert">{error}</p>}</section>;
}

import {useEffect,useState} from 'react';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
type Prefix={prefix:string;description:string;active:boolean};
export function CableTrackerSettings(){
 const {profile}=useAuth();
 const [rows,setRows]=useState<Prefix[]>([]);
 const [prefix,setPrefix]=useState('');
 const [description,setDescription]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 async function load(){const {data,error}=await supabase.rpc('list_cable_prefixes');if(error)setError(error.message);else setRows(data||[]);}
 useEffect(()=>{setRows([]);if(profile?.role==='admin')void load();},[profile?.organization_id,profile?.role]);
 async function save(row:Prefix){if(profile?.role!=='admin'||!profile.organization_id)return;setBusy(true);setError('');try{const {error}=await supabase.from('dealer_cable_prefixes').upsert({...row,organization_id:profile.organization_id});if(error)throw error;setPrefix('');setDescription('');await load();}catch(e){setError((e as {message?:string}).message||'Unable to save prefix');}finally{setBusy(false);}}
 if(profile?.role!=='admin')return null;
 return <section className="space-y-4 p-4"><h2 className="text-lg font-semibold">Cable Tracker</h2><p className="text-sm text-muted">Labels use PREFIX-001. Existing cable identifiers never change.</p>{error&&<p role="alert">{error}</p>}
 <div className="space-y-2">{rows.map(row=><div key={row.prefix} className="flex flex-wrap items-center gap-3 border-b border-subtle py-2"><strong>{row.prefix}</strong><span className="flex-1">{row.description}</span><button disabled={busy} onClick={()=>{setPrefix(row.prefix);setDescription(row.description);}}>Edit</button><button disabled={busy} onClick={()=>void save({...row,active:!row.active})}>{row.active?'Deactivate':'Activate'}</button></div>)}</div>
 <div className="flex flex-wrap gap-2"><input aria-label="Prefix" className="border rounded p-2" value={prefix} maxLength={12} onChange={e=>setPrefix(e.target.value.toUpperCase())} placeholder="Prefix"/><input aria-label="Description" className="border rounded p-2" value={description} maxLength={100} onChange={e=>setDescription(e.target.value)} placeholder="Description"/><button disabled={busy||!(/^[A-Z][A-Z0-9]{0,11}$/.test(prefix))||!description.trim()} onClick={()=>void save({prefix,description:description.trim(),active:rows.find(r=>r.prefix===prefix)?.active??true})}>Save prefix</button></div></section>;
}

import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {createWorkspacePortal} from '../ui/workspacePortal';
import {CableNoteInput} from '../Projects/CableNoteInput';
type Cable={ordinal:number;note:string;source_key:string;prefix:string;sequence:number};
type Line={id:string;description:string;room:string};
export default function ProposalCableTracker({proposalId,lines,onClose}:{proposalId:string;lines:Line[];onClose:()=>void}){
 const [rows,setRows]=useState<Cable[]>([]);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 useEffect(()=>{let active=true;setLoading(true);setError('');setRows([]);
 async function load(){try{const result:Cable[]=[];for(let offset=0;;offset+=500){const {data,error}=await supabase.from('proposal_cable_records').select('source_key,prefix,sequence,ordinal,note').eq('proposal_id',proposalId).eq('retired',false).order('prefix').order('sequence').range(offset,offset+499);if(error)throw error;result.push(...(data||[]));if(!data||data.length<500)break;}if(active)setRows(result);}catch(e){if(active)setError((e as {message?:string}).message||'Cable list unavailable');}finally{if(active)setLoading(false);}}
 void load();return()=>{active=false;};},[proposalId]);
 const byId=new Map(lines.map(l=>[l.id,l]));
 useEffect(()=>{const close=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[onClose]);
 return createWorkspacePortal(<div className="fixed inset-0 z-[9999] bg-black/50 flex items-center justify-center p-3"><section role="dialog" aria-modal="true" aria-label="Cable Tracker" className="bg-canvas text-primary rounded-xl w-full min-w-0 max-w-4xl max-h-[85dvh] flex flex-col"><header className="flex items-center justify-between p-4 border-b border-subtle"><h2 className="font-semibold">Cable Tracker</h2><button type="button" onClick={onClose} autoFocus>Close</button></header><div className="min-w-0 overflow-auto p-4">{error?<p role="alert">{error}</p>:loading?<p>Loading cables…</p>:rows.length===0?<p>No tracked cables in this proposal.</p>:<><p className="text-sm text-muted mb-3">{rows.length} cable runs</p><table className="w-full min-w-[540px] text-sm text-left"><thead><tr><th>Wire Label</th><th className="px-2">Room</th><th>Wire / Model</th><th className="w-[40%]">Note</th></tr></thead><tbody>{rows.map(r=>{const line=byId.get(r.source_key);const label=r.prefix+'-'+String(r.sequence).padStart(3,'0');return <tr key={label} className="border-b border-subtle"><td className="py-2 font-medium">{label}</td><td className="px-2">{line?.room||'Unassigned'}</td><td>{line?.description||'Product details unavailable'}</td><td><CableNoteInput proposalId={proposalId} sourceKey={r.source_key} ordinal={r.ordinal} label={label} note={r.note} onSaved={note=>setRows(old=>old.map(c=>c.source_key===r.source_key&&c.ordinal===r.ordinal?{...c,note}:c))}/></td></tr>;})}</tbody></table></>}</div></section></div>,document.body);
}

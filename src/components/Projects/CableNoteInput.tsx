import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
export function CableNoteInput({proposalId,sourceKey,ordinal,label,note,onSaved}:{proposalId:string;sourceKey:string;ordinal:number;label:string;note:string;onSaved:(note:string)=>void}){
 const [draft,setDraft]=useState(note);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{setDraft(note);},[note,proposalId,sourceKey,ordinal]);
 async function save(){if(busy||draft===note)return;setBusy(true);setError('');try{const {error}=await supabase.rpc('save_cable_note',{p_proposal_id:proposalId,p_source_key:sourceKey,p_ordinal:ordinal,p_note:draft});if(error)throw error;onSaved(draft);}catch(e){setError((e as {message?:string}).message||'Note not saved');}finally{setBusy(false);}}
 return <div className="min-w-[160px]"><input aria-label={'Note for '+label} className="w-full min-h-[44px] rounded border border-subtle bg-canvas px-2 py-1" value={draft} maxLength={2000} disabled={busy} placeholder="Add note…" onChange={e=>setDraft(e.target.value)} onBlur={()=>void save()} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}}/>{busy&&<span role="status" className="text-xs">Saving…</span>}{error&&<div role="alert" className="text-xs">{error} <button type="button" onClick={()=>void save()}>Retry</button></div>}</div>;
}

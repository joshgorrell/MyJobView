import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export function ProposalDesignerAssignment({proposalId,organizationId,status,initialDesigner}:{
 proposalId:string; organizationId?:string|null; status:string; initialDesigner:string|null;
}) {
 const [selected,setSelected]=useState(initialDesigner ?? '');
 const [saved,setSaved]=useState(initialDesigner ?? '');
 const [people,setPeople]=useState<{id:string;full_name:string}[]>([]);
 const [busy,setBusy]=useState(false);
 const [loaded,setLoaded]=useState(false);
 const [error,setError]=useState('');
 const editable=['draft','designing','sent','viewed','ready_to_submit'].includes(status);
 useEffect(()=>{
   let active=true;
   setLoaded(false);setPeople([]);setError('');
   if(!organizationId)return;
   async function load(){
     try {
       const {data,error}=await supabase.from('profiles').select('id,full_name').eq('organization_id',organizationId).eq('is_active',true).is('contact_id',null).order('full_name');
       if(error)throw error;
       if(active){setPeople(data??[]);setLoaded(true);}
     } catch {if(active)setError('Unable to load designers. Reopen the proposal to retry.');}
   }
   void load();
   return ()=>{active=false;};
 },[organizationId]);
 async function save(){
   if(!editable||busy||!loaded||!organizationId)return;
   setBusy(true);setError('');
   try {
     const {data,error}=await supabase.from('proposals').update({designer_id:selected||null})
       .eq('id',proposalId).eq('organization_id',organizationId).in('status',['draft','designing','sent','viewed','ready_to_submit'])
       .select('id').maybeSingle();
     if(error||!data)throw error??new Error('Proposal is no longer editable');
     setSaved(selected);
   } catch {setError('Designer was not saved. Refresh the proposal and try again.');}
   finally{setBusy(false);}
 }
 return <div className="mb-3 flex flex-wrap items-end gap-2">
   <div className="min-w-0 w-full sm:w-64">
     <label htmlFor="existing-proposal-designer" className="block text-xs text-gray-400 mb-1">Designer</label>
     <select id="existing-proposal-designer" value={selected} disabled={!editable||busy||!loaded} onChange={e=>setSelected(e.target.value)} className="w-full bg-gray-900 text-white border border-gray-700 rounded px-2 py-2 text-sm">
       <option value="">Not assigned</option>
       {selected&&!people.some(p=>p.id===selected)&&<option value={selected}>Previously assigned employee</option>}
       {people.map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}
     </select>
   </div>
   {editable&&<button type="button" disabled={busy||!loaded||selected===saved} onClick={save} className="px-3 py-2 rounded bg-blue-600 text-white text-sm disabled:opacity-50">{busy?'Saving…':'Save designer'}</button>}
   {error&&<p role="alert" className="w-full text-xs text-amber-400">{error}</p>}
 </div>;
}

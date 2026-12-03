import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {wireSheetHtml,averyHtml,averyTemplates,type AveryTemplate,type CablePrintRow} from '../../lib/cableTrackerPrint';
import {CableNoteInput} from './CableNoteInput';
type ProjectCableRow=CablePrintRow & {sourceKey:string;ordinal:number;proposalId?:string};
export function ProjectCableTracker({projectId,projectName,readOnly=false}:{projectId:string;projectName:string;readOnly?:boolean}){
 const [rows,setRows]=useState<ProjectCableRow[]>([]);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [revision,setRevision]=useState(0);
 const [generating,setGenerating]=useState(false);
 const [template,setTemplate]=useState<AveryTemplate>('5160');
 const [start,setStart]=useState(1);
 const [copies,setCopies]=useState(2);
 useEffect(()=>{
  let active=true;setRows([]);setError('');setLoading(true);
  async function load(){try{
   const records:any[]=[];const notes:any[]=[];
   for(let offset=0;;offset+=500){const {data,error}=await supabase.from('project_cable_records').select('source_key,ordinal,prefix,sequence,room,location,model').eq('project_id',projectId).eq('retired',false).order('prefix').order('sequence').range(offset,offset+499);if(error)throw error;records.push(...(data||[]));if(!data||data.length<500)break;}
   for(let offset=0;;offset+=500){const {data,error}=await supabase.rpc('project_cable_notes',{p_project_id:projectId}).order('source_key').order('ordinal').range(offset,offset+499);if(error)throw error;notes.push(...(data||[]));if(!data||data.length<500)break;}
   const byKey=new Map(notes.map(n=>[n.source_key+':'+n.ordinal,n]));
   if(active)setRows(records.map(row=>{const n=byKey.get(row.source_key+':'+row.ordinal);return {label:row.prefix+'-'+String(row.sequence).padStart(3,'0'),room:row.room,location:row.location,model:row.model,sourceKey:row.source_key,ordinal:row.ordinal,proposalId:n?.proposal_id,note:n?.note||''};}));
  }catch(e){if(active)setError((e as {message?:string}).message||'Cable list unavailable.');}finally{if(active)setLoading(false);}}
  void load();
  return()=>{active=false};
 },[projectId,revision]);
 async function generate(){setGenerating(true);setError('');try{const {error}=await supabase.rpc('generate_project_cables',{p_project_id:projectId});if(error)throw error;setRevision(v=>v+1);}catch(e){setError((e as {message?:string}).message||'Cable generation failed.');}finally{setGenerating(false);}}
 function print(html:string){
  const popup=window.open('','_blank');
  if(!popup){setError('Allow popups to print cable sheets.');return;}
  popup.opener=null;popup.document.open();popup.document.write(html);popup.document.close();popup.focus();popup.print();
 }
 return <section className="min-w-0 max-w-full rounded-xl border p-4 space-y-3"><h3 className="font-semibold">Cable Tracker</h3>
 {!readOnly&&<button type="button" disabled={generating||loading} onClick={generate}>{generating?"Generating…":"Generate Cable List"}</button>}
 {error&&<p role="alert">{error}</p>}
 {loading?<p>Loading cables…</p>:!rows.length?<p>No generated cable records.</p>:<>
 <div className="flex flex-wrap gap-2"><button type="button" onClick={()=>print(wireSheetHtml(rows,projectName))}>Print Pre-Wire Sheet</button>
 <select aria-label="Avery template" value={template} onChange={e=>{setTemplate(e.target.value as AveryTemplate);setStart(1);}}>{['5160','5167','5161','5163'].map(t=><option key={t}>{t}</option>)}</select>
 <label>First label <input aria-label="First label" type="number" min={1} max={averyTemplates[template].columns*averyTemplates[template].rows} value={start} onChange={e=>setStart(Number(e.target.value))}/></label>
 <label>Copies per cable <select value={copies} onChange={e=>setCopies(Number(e.target.value))}><option value={2}>2 (both ends)</option><option value={1}>1</option></select></label>
 <button type="button" disabled={!Number.isInteger(start)||start<1||start>averyTemplates[template].columns*averyTemplates[template].rows} onClick={()=>print(averyHtml(rows,template,copies,start))}>Print Avery Labels</button></div>
 <div className="min-w-0 max-w-full overflow-x-auto"><table className="w-full min-w-[540px] text-sm"><thead><tr><th>Wire Label</th><th className="px-2">Room</th><th>Wire / Model</th><th className="w-[40%]">Note</th></tr></thead><tbody>{rows.map(row=><tr key={row.label}><td>{row.label}</td><td className="px-2">{row.room}</td><td>{row.model}</td><td>{!readOnly&&row.proposalId?<CableNoteInput proposalId={row.proposalId} sourceKey={row.sourceKey} ordinal={row.ordinal} label={row.label} note={row.note||''} onSaved={note=>setRows(old=>old.map(c=>c.label===row.label?{...c,note}:c))}/>:row.note}</td></tr>)}</tbody></table></div>
 </>}
 </section>;
}

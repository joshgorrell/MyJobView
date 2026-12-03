import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {wireSheetHtml,averyHtml,type AveryTemplate,type CablePrintRow} from '../../lib/cableTrackerPrint';
export function ProjectCableTracker({projectId,projectName,readOnly=false}:{projectId:string;projectName:string;readOnly?:boolean}){
 const [rows,setRows]=useState<CablePrintRow[]>([]);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [revision,setRevision]=useState(0);
 const [generating,setGenerating]=useState(false);
 const [template,setTemplate]=useState<AveryTemplate>('5160');
 useEffect(()=>{
  let active=true;setRows([]);setError('');setLoading(true);
  supabase.from('project_cable_records').select('prefix,sequence,room,location,model').eq('project_id',projectId).eq('retired',false).order('prefix').order('sequence').then(({data,error})=>{
   if(!active)return;
   if(error)setError('Cable list unavailable.');else setRows((data||[]).map(row=>({label:row.prefix+'-'+String(row.sequence).padStart(3,'0'),room:row.room,location:row.location,model:row.model})));
   setLoading(false);
  });
  return()=>{active=false};
 },[projectId,revision]);
 async function generate(){setGenerating(true);setError('');try{const {error}=await supabase.rpc('generate_project_cables',{p_project_id:projectId});if(error)throw error;setRevision(v=>v+1);}catch(e){setError((e as {message?:string}).message||'Cable generation failed.');}finally{setGenerating(false);}}
 function print(html:string){
  const popup=window.open('','_blank');
  if(!popup){setError('Allow popups to print cable sheets.');return;}
  popup.opener=null;popup.document.open();popup.document.write(html);popup.document.close();popup.focus();popup.print();
 }
 return <section className="rounded-xl border p-4 space-y-3"><h3 className="font-semibold">Cable Tracker</h3>
 {!readOnly&&<button type="button" disabled={generating||loading} onClick={generate}>{generating?"Generating…":"Generate Cable List"}</button>}
 {error&&<p role="alert">{error}</p>}
 {loading?<p>Loading cables…</p>:!rows.length?<p>No generated cable records.</p>:<>
 <div className="flex flex-wrap gap-2"><button type="button" onClick={()=>print(wireSheetHtml(rows,projectName))}>Print Pre-Wire Sheet</button>
 <select aria-label="Avery template" value={template} onChange={e=>setTemplate(e.target.value as AveryTemplate)}>{['5160','5167','5161','5163'].map(t=><option key={t}>{t}</option>)}</select>
 <button type="button" onClick={()=>print(averyHtml(rows,template))}>Print Avery Labels</button></div>
 <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Wire Label</th><th>Room</th><th>Location</th><th>Wire / Model</th></tr></thead><tbody>{rows.map(row=><tr key={row.label}><td>{row.label}</td><td>{row.room}</td><td>{row.location}</td><td>{row.model}</td></tr>)}</tbody></table></div>
 </>}
 </section>;
}

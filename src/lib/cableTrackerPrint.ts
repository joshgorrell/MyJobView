// Pure print layout helpers. Inputs are persisted cable records, never regenerated IDs.
export interface CablePrintRow { label: string; room: string; location: string; model: string; note?: string }
export const averyTemplates = {
  '5160': {columns:3,rows:10,width:2.625,height:1,left:0.1875,top:0.5,pitchX:2.75,pitchY:1},
  '5167': {columns:4,rows:20,width:1.75,height:0.5,left:0.5,top:0.5,pitchX:1.9375,pitchY:0.5},
  '5161': {columns:2,rows:10,width:4,height:1,left:0.15625,top:0.5,pitchX:4.1875,pitchY:1},
  '5163': {columns:2,rows:5,width:4,height:2,left:0.15625,top:0.5,pitchX:4.1875,pitchY:2},
} as const;
export type AveryTemplate = keyof typeof averyTemplates;
export function labelPositions(rows: CablePrintRow[], template: AveryTemplate, copies=2, start=1) {
  const t=averyTemplates[template], capacity=t.columns*t.rows;
  if(!Number.isInteger(copies)||copies<1||copies>4||!Number.isInteger(start)||start<1||start>capacity) throw new Error('Invalid label print options');
  return rows.flatMap(row=>Array.from({length:copies},()=>row)).map((row,i)=>{
    const index=i+start-1, slot=index%capacity;
    return {row,page:Math.floor(index/capacity),x:t.left+(slot%t.columns)*t.pitchX,y:t.top+Math.floor(slot/t.columns)*t.pitchY,width:t.width,height:t.height};
  });
}
const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function wireSheetHtml(rows:CablePrintRow[],project:string) {
  const rooms=new Map<string,CablePrintRow[]>();
  for(const row of rows) {const key=row.room||'Unassigned'; rooms.set(key,[...(rooms.get(key)||[]),row]);}
  return '<!doctype html><html><head><meta charset="utf-8"><title>Pre-Wire Sheet</title><style>@page{size:letter portrait;margin:.5in}body{font:11pt Arial;color:#111}table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}td,th{padding:7px;border-bottom:1px solid #999;text-align:left}td:last-child{width:34%;height:.3in}h2{break-after:avoid}</style></head><body><h1>Pre-Wire Sheet</h1><p>'+escapeHtml(project)+'</p>'+[...rooms].map(([room,items])=>'<h2>'+escapeHtml(room)+'</h2><table><thead><tr><th>Wire Label</th><th>Location</th><th>Wire / Model</th><th>Note</th></tr></thead><tbody>'+items.map(row=>'<tr><td>'+escapeHtml(row.label)+'</td><td>'+escapeHtml(row.location||row.room)+'</td><td>'+escapeHtml(row.model)+'</td><td>'+escapeHtml(row.note||'')+'</td></tr>').join('')+'</tbody></table>').join('')+'</body></html>';
}
export function averyHtml(rows:CablePrintRow[],template:AveryTemplate,copies=2,start=1) {
 const positions=labelPositions(rows,template,copies,start), pages=new Map<number,typeof positions>();
 for(const p of positions) pages.set(p.page,[...(pages.get(p.page)||[]),p]);
 return '<!doctype html><html><head><meta charset="utf-8"><title>Cable Labels</title><style>@page{size:letter portrait;margin:0}body{margin:0;font:10pt Arial}.sheet{position:relative;width:8.5in;height:11in;break-after:page}.sheet:last-child{break-after:auto}.label{position:absolute;box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:.04in}.label strong{font-size:12pt}</style></head><body>'+[...pages.values()].map(items=>'<div class="sheet">'+items.map(p=>'<div class="label" style="left:'+p.x+'in;top:'+p.y+'in;width:'+p.width+'in;height:'+p.height+'in"><strong>'+escapeHtml(p.row.label)+'</strong><span>'+escapeHtml(p.row.room)+'</span></div>').join('')+'</div>').join('')+'</body></html>';
}

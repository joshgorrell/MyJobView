export interface CableScope { sourceKey:string; prefix:string; quantity:number; room:string; location:string; model:string }
export interface CableRecord { sourceKey:string; prefix:string; ordinal:number; sequence:number; label:string; room:string; location:string; model:string; retired:boolean }
 // Inputs must be normalized approved scope, with package parents excluded when components are expanded.
 // Persist the returned ledger atomically under a project lock; never discard retired records.
export function reconcileCableRecords(previous:readonly CableRecord[], scope:readonly CableScope[]):CableRecord[] {
 const records=previous.map(row=>({...row}));
 const keys=new Set<string>(), max=new Map<string,number>();
 for(const row of records) max.set(row.prefix,Math.max(max.get(row.prefix)||0,row.sequence));
 for(const item of scope){
  if(!item.sourceKey||keys.has(item.sourceKey)) throw new Error('Duplicate or missing cable scope identity');
  keys.add(item.sourceKey);
  if(!/^[A-Z][A-Z0-9]{0,11}$/.test(item.prefix)||!Number.isSafeInteger(item.quantity)||item.quantity<0||item.quantity>10000) throw new Error('Invalid cable scope');
  const active=records.filter(row=>row.sourceKey===item.sourceKey&&!row.retired).sort((a,b)=>a.ordinal-b.ordinal);
  // Existing cable labels remain unchanged even when the catalog prefix changes.
  active.forEach((row,i)=>{if(i>=item.quantity) row.retired=true; else Object.assign(row,{room:item.room,location:item.location,model:item.model});});
  let ordinal=records.filter(row=>row.sourceKey===item.sourceKey).reduce((n,row)=>Math.max(n,row.ordinal),0);
  for(let i=active.length;i<item.quantity;i++){
   const sequence=(max.get(item.prefix)||0)+1;max.set(item.prefix,sequence);
   records.push({sourceKey:item.sourceKey,prefix:item.prefix,ordinal:++ordinal,sequence,label:item.prefix+'-'+String(sequence).padStart(3,'0'),room:item.room,location:item.location,model:item.model,retired:false});
  }
 }
 for(const row of records) if(!keys.has(row.sourceKey)) row.retired=true;
 return records;
}

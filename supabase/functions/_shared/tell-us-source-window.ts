export function tellUsSourceWindow(source:string,terms:string[],limit=2200):string{
 if(source.length<=limit)return source;
 const lower=source.toLowerCase();
 let best=0,score=0;
 for(const term of terms){
 if(term.length<4)continue;
 let offset=lower.indexOf(term),count=0;
 while(offset>=0&&count++<40){
 const start=Math.max(0,Math.min(source.length-limit,offset-Math.floor(limit/3)));
 const window=lower.slice(start,start+limit);
 const rank=terms.reduce((n,t)=>n+(window.includes(t)?1:0),0);
 if(rank>score){score=rank;best=start;}
 offset=lower.indexOf(term,offset+term.length);
 }
 }
 return source.slice(best,best+limit);
}

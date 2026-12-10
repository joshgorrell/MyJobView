// Bound repository reads so a stalled provider cannot consume the entire investigation lease.
async function bounded<T>(read:()=>Promise<T>,timeoutMs:number):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
  return await Promise.race([Promise.resolve().then(read),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("Repository evidence timeout")),timeoutMs);})]);
 } finally {if(timer!==undefined) clearTimeout(timer);}
}
export async function collectTellUsEvidence(readCommit:()=>Promise<string|null>,readSource:()=>Promise<string>,timeoutMs=15000){
 const [commit,source]=await Promise.allSettled([bounded(readCommit,timeoutMs),bounded(readSource,timeoutMs)]);
 return {evidence:commit.status==="fulfilled"?commit.value:null,source:source.status==="fulfilled"?source.value:"",incomplete:commit.status==="rejected"||source.status==="rejected"};
}
export function canStartTellUsReview(lease:string,deadline:string,now=Date.now()){
 const remaining=Math.min(Date.parse(lease),Date.parse(deadline))-now;
 return Number.isFinite(remaining)&&remaining>=90000;
}

export async function collectTellUsEvidence(readCommit:()=>Promise<string|null>,readSource:()=>Promise<string>){
 const [commit,source]=await Promise.allSettled([Promise.resolve().then(readCommit),Promise.resolve().then(readSource)]);
 return {evidence:commit.status==="fulfilled"?commit.value:null,source:source.status==="fulfilled"?source.value:"",incomplete:commit.status==="rejected"||source.status==="rejected"};
}
export function canStartTellUsReview(lease:string,deadline:string,now=Date.now()){
 const remaining=Math.min(Date.parse(lease),Date.parse(deadline))-now;
 return Number.isFinite(remaining)&&remaining>=90000;
}

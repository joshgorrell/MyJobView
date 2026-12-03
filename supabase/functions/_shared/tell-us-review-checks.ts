export async function tellUsReviewChecks(token:string,sha:unknown,transport:typeof fetch=fetch):Promise<string>{
 if(typeof sha!=="string"||!/^[a-f0-9]{40}$/.test(sha))return "CI status unavailable.";
 try{
 const response=await transport("https://api.github.com/repos/joshgorrell/MyJobView/commits/"+sha+"/check-runs?per_page=100&filter=latest",{headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(5000)});
 if(!response.ok)return "CI status unavailable.";
 const data=await response.json(),runs=data.check_runs;
 if(!Array.isArray(runs)||!Number.isInteger(data.total_count)||data.total_count!==runs.length||runs.some((r:any)=>r.head_sha!==sha))return "CI status incomplete.";
 if(!runs.length)return "CI not started or no checks reported.";
 if(runs.some((r:any)=>["failure","cancelled","timed_out","action_required","startup_failure","stale"].includes(r.conclusion)))return "CI reports unsuccessful checks; review required.";
 if(runs.some((r:any)=>r.status!=="completed"))return "CI pending.";
 if(runs.every((r:any)=>r.conclusion==="success"))return "All reported checks passed; required-check coverage and fix correctness still unverified.";
 return "CI completed with skipped or inconclusive checks; review required.";
 }catch{return "CI status unavailable.";}
}

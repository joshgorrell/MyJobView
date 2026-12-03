import {tellUsReviewChecks} from "./tell-us-review-checks.ts";
export async function finalReviewSnapshot(token:string|undefined,id:string,transport:typeof fetch=fetch):Promise<string>{
 if(!token||!/^[a-f0-9-]{36}$/.test(id))return "";
 try{
 const branch="tell-us-review/"+id;
 const response=await transport("https://api.github.com/repos/joshgorrell/MyJobView/pulls?state=all&head="+encodeURIComponent("joshgorrell:"+branch),{headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json"},redirect:"error",signal:AbortSignal.timeout(5000)});
 if(!response.ok)return "Final CI refresh unavailable.";
 const rows=await response.json();
 if(!Array.isArray(rows))return "Final CI refresh unavailable.";
 const pr=rows.find((p:any)=>p.head?.ref===branch&&p.base?.ref==="main"&&Number.isInteger(p.number));
 if(!pr)return "";
 return "Final review snapshot: PR #"+pr.number+" ("+(pr.state==="open"?"open":"closed")+"). "+await tellUsReviewChecks(token,pr.head.sha,transport);
 }catch{return "Final CI refresh unavailable.";}
}

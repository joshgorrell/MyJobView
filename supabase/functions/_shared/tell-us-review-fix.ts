import {tellUsReviewChecks} from "./tell-us-review-checks.ts";
import {validateReviewPlan} from "./tell-us-review-plan.ts";
export function isAllowedReviewReplacement(path:string,revision:string,before:string,after:string):boolean{
 const source="Revision "+revision+"\n"+path+"\n"+before;
 const candidates:unknown[]=[];
 if(before.startsWith(">")&&before.endsWith("<")&&after.startsWith(">")&&after.endsWith("<")) candidates.push({kind:"text",path,before:before.slice(1,-1),after:after.slice(1,-1)});
 if(before.startsWith('className="')&&before.endsWith('"')&&after.startsWith(before.slice(0,-1)+" ")&&after.endsWith('"')) candidates.push({kind:"layout",path,before,after:after.slice(before.length,-1)});
 candidates.push({kind:"button-type",path,before,after:"button"});
 return candidates.some(candidate=>{const plan=validateReviewPlan(candidate,source);return plan?.before===before&&plan.after===after;});
}
// Review-only remediation: fixed repository, deterministic branch, no merge endpoint.
export async function openReviewFix(token: string, id: string, revision: string, path: string, before: string, after: string, transport: typeof fetch = fetch): Promise<string> {
 if (!/^[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{40}$/.test(revision)) throw Error("Invalid identity");
 // Restrict initial rollout to UI source, excluding privileged and infrastructure code.
 if (!/^src\/components\/[A-Za-z0-9_/-]+\.tsx$/.test(path) || /auth|admin|payment|billing|security|credential|tellus/i.test(path)) throw Error("Path not eligible");
 if (!before.trim() || before.length>1500 || !after.trim() || after.length>1500 || before===after) throw Error("Invalid replacement");
 if(!isAllowedReviewReplacement(path,revision,before,after)) throw Error("Replacement outside review policy");
 const base="https://api.github.com/repos/joshgorrell/MyJobView";
 const branch="tell-us-review/"+id;
 const request=async (suffix:string,method="GET",body?:unknown,allowed:number[]=[200])=>{
  const res=await transport(base+suffix,{method,redirect:"error",signal:AbortSignal.timeout(10000),headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!allowed.includes(res.status)) throw Error("GitHub review HTTP "+res.status);
  return res.status===404 ? null : res.json();
 };
 const existing=await request("/pulls?state=all&head="+encodeURIComponent("joshgorrell:"+branch));
 const prior=existing.find((p:any)=>p.head?.ref===branch && p.base?.ref==="main");
 if(prior) return "Existing review PR #"+prior.number+" (state "+prior.state+"): "+prior.html_url+"\n"+await tellUsReviewChecks(token,prior.head?.sha,transport);
 const head=await request("/git/ref/heads/main");
 if(head.object?.sha!==revision) throw Error("Repository revision changed");
 const encoded=path.split("/").map(encodeURIComponent).join("/");
 const file=await request("/contents/"+encoded+"?ref="+revision);
 if(file.type!=="file" || file.encoding!=="base64" || file.size>40000 || !/^[a-f0-9]{40}$/.test(file.sha)) throw Error("Invalid source");
 const original=new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(file.content.replace(/\s/g,"")),c=>c.charCodeAt(0)));
 if(original.split(before).length!==2) throw Error("Replacement must match exactly once");
 const updated=original.replace(before,()=>after);
 const branchRef="/git/ref/heads/"+branch;
 let ref=await request(branchRef,"GET",undefined,[200,404]);
 if(!ref) {
  try { ref=await request("/git/refs","POST",{ref:"refs/heads/"+branch,sha:revision},[201]); }
  catch { ref=await request(branchRef); }
 }
 const branchSha=ref?.object?.sha;
 if(!/^[a-f0-9]{40}$/.test(branchSha)) throw Error("Invalid review branch");
 if(branchSha!==revision) {
  const comparison=await request("/compare/"+revision+"..."+branchSha);
  if(comparison.ahead_by!==1 || comparison.behind_by!==0 || comparison.files?.length!==1 || comparison.files[0].filename!==path || comparison.files[0].status!=="modified") throw Error("Unexpected review branch changes");
  const recovered=await request("/contents/"+encoded+"?ref="+branchSha);
  if(recovered.encoding!=="base64" || new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(recovered.content.replace(/\s/g,"")),c=>c.charCodeAt(0)))!==updated) throw Error("Review branch content mismatch");
 }
 const bytes=new TextEncoder().encode(updated);
 if(branchSha===revision) await request("/contents/"+encoded,"PUT",{message:"Tell Us: proposed UI correction for review",content:btoa(Array.from(bytes,c=>String.fromCharCode(c)).join("")),sha:file.sha,branch},[200]);
 let pr;
 try { pr=await request("/pulls","POST",{title:"Tell Us: proposed UI correction",head:branch,base:"main",draft:true,body:"Automated proposal. Unverified; human review and passing CI required. Do not merge automatically."},[201]); } catch {
  const rows=await request("/pulls?state=all&head="+encodeURIComponent("joshgorrell:"+branch));
  pr=rows.find((p:any)=>p.head?.ref===branch && p.base?.ref==="main");
  if(!pr) throw Error("Review PR creation not confirmed");
 }
 if(!Number.isInteger(pr.number)) throw Error("Invalid PR response");
 return "Draft PR #"+pr.number+" awaiting human review: https://github.com/joshgorrell/MyJobView/pull/"+pr.number+"\n"+await tellUsReviewChecks(token,pr.head?.sha,transport);
}

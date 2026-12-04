import { openReviewFix } from "./tell-us-review-fix.ts";

Deno.test("retry recovers a committed correction from wrapped GitHub base64", async () => {
 const revision="a".repeat(40), branchSha="b".repeat(40), blob="c".repeat(40);
 const id="12345678-1234-1234-1234-123456789abc";
 const path="src/components/Example.tsx";
 const before=">old value<", after=">new value<";
 const wrapped=btoa(after).match(/.{1,4}/g)!.join("\n");
 let posts=0;
 const transport: typeof fetch=async (input,init)=>{
  const url=String(input), method=init?.method;
  const json=(data:unknown,status=200)=>Response.json(data,{status});
  if(url.includes("/pulls?")) return json([]);
  if(url.endsWith("/git/ref/heads/main")) return json({object:{sha:revision}});
  if(url.includes("/contents/") && url.endsWith(revision)) return json({type:"file",encoding:"base64",size:before.length,sha:blob,content:btoa(before)});
  if(url.includes("/git/ref/heads/tell-us-review/")) return json({object:{sha:branchSha}});
  if(url.includes("/compare/")) return json({ahead_by:1,behind_by:0,files:[{filename:path,status:"modified"}]});
  if(url.includes("/contents/") && url.endsWith(branchSha)) return json({encoding:"base64",content:wrapped});
  if(url.endsWith("/pulls") && method==="POST"){posts++;return json({number:42,head:{sha:branchSha}},201);}
  if(url.includes("/check-runs")) return json({check_runs:[]});
  if(url.includes("/status")) return json({state:"pending",statuses:[]});
  throw Error("Unexpected request "+method+" "+url);
 };
 const result=await openReviewFix("mock",id,revision,path,before,after,transport);
 if(posts!==1 || !result.includes("Draft PR #42")) throw Error("Recovery did not create exactly one draft PR");
});

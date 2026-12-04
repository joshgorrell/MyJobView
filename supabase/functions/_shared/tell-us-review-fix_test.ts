import { openReviewFix } from "./tell-us-review-fix.ts";
const id="12345678-1234-1234-1234-123456789abc", rev="a".repeat(40);
Deno.test("creates draft PR from pinned source without merge",async()=>{
 const calls:{url:string;method:string;body:any}[]=[];
 const replies=[[],{object:{sha:rev}},{type:"file",encoding:"base64",size:3,sha:rev,content:btoa(">Old<")},null,{object:{sha:rev}},{},{number:42}];
 const transport:typeof fetch=async(input,init)=>{
  calls.push({url:String(input),method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):null});
  return Response.json(replies[calls.length-1],{status:[200,200,200,404,201,200,201][calls.length-1]});
 };
 const result=await openReviewFix("test",id,rev,"src/components/Example.tsx",">Old<",">New<",transport);
 if(!result.includes("#42")||calls.length!==7||calls[6].body.draft!==true||calls[5].body.branch==="main"||atob(calls[5].body.content)!==">New<"||calls.some(c=>c.url.includes("/merge"))) throw Error("Unsafe review flow");
});
Deno.test("rejects privileged path before network",async()=>{
 let called=false;
 try {await openReviewFix("test",id,rev,"src/components/Admin.tsx",">Old<",">New<",async()=>{called=true;throw Error("network")});} catch(e){if(called||String(e).includes("network"))throw e;return;}
 throw Error("Expected rejection");
});

Deno.test("recovers an already committed correction without another write",async()=>{
 const next="b".repeat(40),path="src/components/Example.tsx";
 const replies=[[],{object:{sha:rev}},{type:"file",encoding:"base64",size:3,sha:rev,content:btoa(">Old<")},{object:{sha:next}},{ahead_by:1,behind_by:0,files:[{filename:path,status:"modified"}]},{encoding:"base64",content:btoa(">New<")},{number:43}];
 let i=0;
 const transport:typeof fetch=async(input,init)=>{if(init?.method==="PUT"||String(input).endsWith("/git/refs"))throw Error("Unexpected write");return Response.json(replies[i],{status:i++===6?201:200});};
 const result=await openReviewFix("test",id,rev,path,">Old<",">New<",transport);
 if(!result.includes("#43")||i!==7)throw Error("Recovery failed");
});

Deno.test("write boundary rejects arbitrary executable replacements before network",async()=>{
 for(const [before,after] of [["old","new"],[">Old<",">{run()}<"],['className="flex"','className="flex hidden"'],['<button type="submit">','<button type="button">']]){
 let called=false,rejected=false;
 try{await openReviewFix("test",id,rev,"src/components/Example.tsx",before,after,async()=>{called=true;throw Error("network");});}catch{rejected=true;}
 if(called||!rejected)throw Error("Unsafe write reached network");
 }
});
